//! Finding a file again on macOS: `NSURL` bookmarks, volume UUIDs and `fsgetpath` (07 §2, spike F1).
//! Behind a trait so resolution can be unit tested with a fake.
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use super::model::Identity;

/// Result of looking a file up by volume and file id.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Lookup {
    Found(PathBuf),
    Missing,
    /// No mounted volume has that UUID.
    Offline,
}

pub trait Locator: Send + Sync {
    fn bookmark(&self, path: &Path) -> Option<Vec<u8>>;
    /// The path a bookmark points at, and whether it is stale.
    fn resolve_bookmark(&self, data: &[u8]) -> Option<(PathBuf, bool)>;
    fn volume_uuid(&self, path: &Path) -> Option<String>;
    fn find_by_id(&self, volume_uuid: &str, file_id: u64) -> Lookup;
}

/// The identity of the regular file at `path` (volume, inode, size, mtime).
pub fn identity_of(path: &Path, locator: &dyn Locator) -> std::io::Result<Identity> {
    let meta = std::fs::metadata(path)?;
    Ok(Identity {
        volume_uuid: locator.volume_uuid(path),
        file_id: meta.ino(),
        size: meta.len(),
        mtime: iso_time(meta.modified().ok()),
    })
}

/// Nanosecond precision, so two same-size writes within one second still count as a change.
fn iso_time(time: Option<SystemTime>) -> String {
    time.map(|t| chrono::DateTime::<chrono::Utc>::from(t).to_rfc3339_opts(chrono::SecondsFormat::Nanos, true))
        .unwrap_or_default()
}

#[cfg(target_os = "macos")]
pub use mac::MacLocator;

/// Without bookmarks and volume ids a link is found by its path alone (rename tracking is macOS only).
/// Built with `MacLocator::default()` on every platform, like the macOS one.
#[cfg(not(target_os = "macos"))]
#[derive(Default)]
pub struct MacLocator {
    _private: (),
}

#[cfg(not(target_os = "macos"))]
impl Locator for MacLocator {
    fn bookmark(&self, _path: &Path) -> Option<Vec<u8>> {
        None
    }

    fn resolve_bookmark(&self, _data: &[u8]) -> Option<(PathBuf, bool)> {
        None
    }

    fn volume_uuid(&self, _path: &Path) -> Option<String> {
        None
    }

    fn find_by_id(&self, _volume_uuid: &str, _file_id: u64) -> Lookup {
        Lookup::Missing
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use super::*;
    use std::ffi::{c_char, CStr, CString};
    use std::sync::Mutex;
    use std::time::{Duration, Instant};

    use objc2::rc::{autoreleasepool, Retained};
    use objc2::runtime::{AnyObject, Bool};
    use objc2_foundation::{
        NSData, NSFileManager, NSString, NSURLBookmarkCreationOptions, NSURLBookmarkResolutionOptions,
        NSURLVolumeUUIDStringKey, NSVolumeEnumerationOptions, NSURL,
    };

    extern "C" {
        // <sys/fsgetpath.h>; the libc crate does not declare it (F1).
        fn fsgetpath(buf: *mut c_char, size: usize, fsid: *mut libc::fsid_t, obj_id: u64) -> isize;
    }

    const VOLUME_CACHE_TTL: Duration = Duration::from_secs(2);

    /// Mounted volumes by UUID, and when they were listed.
    type VolumeCache = Option<(Instant, Vec<(String, PathBuf)>)>;

    /// The real locator. Mounted volumes are cached briefly, so resolving many links enumerates once.
    #[derive(Default)]
    pub struct MacLocator {
        volumes: Mutex<VolumeCache>,
    }

    impl MacLocator {
        fn mounted_volumes(&self) -> Vec<(String, PathBuf)> {
            let Ok(mut cache) = self.volumes.lock() else { return enumerate_volumes() };
            if let Some((at, vols)) = cache.as_ref() {
                if at.elapsed() < VOLUME_CACHE_TTL {
                    return vols.clone();
                }
            }
            let vols = enumerate_volumes();
            *cache = Some((Instant::now(), vols.clone()));
            vols
        }
    }

    fn url_of(path: &Path) -> Retained<NSURL> {
        NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()))
    }

    fn url_volume_uuid(url: &NSURL) -> Option<String> {
        let mut value: Option<Retained<AnyObject>> = None;
        // SAFETY: the key is a Foundation constant and `value` is a valid out-parameter.
        unsafe { url.getResourceValue_forKey_error(&mut value, NSURLVolumeUUIDStringKey) }.ok()?;
        Some(value?.downcast::<NSString>().ok()?.to_string())
    }

    fn enumerate_volumes() -> Vec<(String, PathBuf)> {
        autoreleasepool(|_| {
            let manager = NSFileManager::defaultManager();
            let Some(urls) =
                manager.mountedVolumeURLsIncludingResourceValuesForKeys_options(None, NSVolumeEnumerationOptions(0))
            else {
                return Vec::new();
            };
            urls.iter()
                .filter_map(|url| Some((url_volume_uuid(&url)?, PathBuf::from(url.path()?.to_string()))))
                .collect()
        })
    }

    impl Locator for MacLocator {
        fn bookmark(&self, path: &Path) -> Option<Vec<u8>> {
            autoreleasepool(|_| {
                let data = url_of(path)
                    .bookmarkDataWithOptions_includingResourceValuesForKeys_relativeToURL_error(
                        NSURLBookmarkCreationOptions(0),
                        None,
                        None,
                    )
                    .map_err(|e| tracing::warn!(error = %e.localizedDescription(), "bookmark creation failed"))
                    .ok()?;
                Some(data.to_vec())
            })
        }

        fn resolve_bookmark(&self, data: &[u8]) -> Option<(PathBuf, bool)> {
            autoreleasepool(|_| {
                let data = NSData::with_bytes(data);
                let mut stale = Bool::NO;
                let options =
                    NSURLBookmarkResolutionOptions::WithoutUI | NSURLBookmarkResolutionOptions::WithoutMounting;
                // SAFETY: `data` is bookmark bytes owned for the call and `stale` is a valid out-parameter.
                let url = unsafe {
                    NSURL::URLByResolvingBookmarkData_options_relativeToURL_bookmarkDataIsStale_error(
                        &data, options, None, &mut stale,
                    )
                }
                .ok()?;
                Some((PathBuf::from(url.path()?.to_string()), stale.as_bool()))
            })
        }

        fn volume_uuid(&self, path: &Path) -> Option<String> {
            autoreleasepool(|_| url_volume_uuid(&url_of(path)))
        }

        fn find_by_id(&self, volume_uuid: &str, file_id: u64) -> Lookup {
            let Some((_, mount)) = self.mounted_volumes().into_iter().find(|(uuid, _)| uuid == volume_uuid) else {
                return Lookup::Offline;
            };
            let Ok(c_mount) = CString::new(mount.to_string_lossy().as_bytes()) else { return Lookup::Missing };
            // SAFETY: zeroed statfs is a valid out-parameter; `c_mount` is NUL-terminated.
            let mut st: libc::statfs = unsafe { std::mem::zeroed() };
            if unsafe { libc::statfs(c_mount.as_ptr(), &mut st) } != 0 {
                return Lookup::Missing;
            }
            let mut buf = vec![0 as c_char; libc::PATH_MAX as usize];
            // SAFETY: `buf` has `buf.len()` bytes and `st.f_fsid` is the volume's fsid from statfs.
            let written = unsafe { fsgetpath(buf.as_mut_ptr(), buf.len(), &mut st.f_fsid, file_id) };
            if written < 0 {
                return Lookup::Missing;
            }
            // SAFETY: fsgetpath wrote a NUL-terminated path into `buf`.
            let path = unsafe { CStr::from_ptr(buf.as_ptr()) }.to_string_lossy().to_string();
            Lookup::Found(PathBuf::from(path))
        }
    }
}

#[cfg(test)]
pub mod fake {
    //! An in-memory locator: bookmarks are the path they were made for, redirected by `moves`.
    use super::*;
    use std::collections::HashMap;
    use std::sync::Mutex;

    #[derive(Default)]
    pub struct FakeLocator {
        pub volume: Option<String>,
        pub offline: bool,
        /// Where a bookmark made for a path now points (a move the bookmark followed).
        pub moves: Mutex<HashMap<PathBuf, PathBuf>>,
        pub by_id: Mutex<HashMap<u64, PathBuf>>,
        pub bookmark_calls: Mutex<u32>,
    }

    impl Locator for FakeLocator {
        fn bookmark(&self, path: &Path) -> Option<Vec<u8>> {
            *self.bookmark_calls.lock().unwrap() += 1;
            Some(path.to_string_lossy().as_bytes().to_vec())
        }

        fn resolve_bookmark(&self, data: &[u8]) -> Option<(PathBuf, bool)> {
            let made_for = PathBuf::from(String::from_utf8(data.to_vec()).ok()?);
            let moved = self.moves.lock().unwrap().get(&made_for).cloned();
            let target = moved.clone().unwrap_or(made_for);
            target.is_file().then_some((target, moved.is_some()))
        }

        fn volume_uuid(&self, _path: &Path) -> Option<String> {
            self.volume.clone()
        }

        fn find_by_id(&self, _volume_uuid: &str, file_id: u64) -> Lookup {
            if self.offline {
                return Lookup::Offline;
            }
            match self.by_id.lock().unwrap().get(&file_id) {
                Some(path) if path.is_file() => Lookup::Found(path.clone()),
                _ => Lookup::Missing,
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn identity_reads_size_inode_and_mtime() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.txt");
        std::fs::write(&path, b"hello").unwrap();
        let id = identity_of(&path, &fake::FakeLocator { volume: Some("V".into()), ..Default::default() }).unwrap();
        assert_eq!(id.size, 5);
        assert!(id.file_id > 0);
        assert!(id.mtime.ends_with('Z'));
        assert_eq!(id.volume_uuid.as_deref(), Some("V"));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn mac_locator_finds_the_boot_volume_and_a_file_by_id() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.txt");
        std::fs::write(&path, b"x").unwrap();
        let locator = MacLocator::default();
        let id = identity_of(&path, &locator).unwrap();
        let uuid = id.volume_uuid.clone().expect("a volume uuid");
        let Lookup::Found(found) = locator.find_by_id(&uuid, id.file_id) else { panic!("not found by id") };
        assert_eq!(found.canonicalize().unwrap(), path.canonicalize().unwrap());
        assert_eq!(locator.find_by_id("00000000-0000-0000-0000-000000000000", 1), Lookup::Offline);
    }
}
