//! F1 spike: macOS link identity from Rust (07 §2 steps 2 and 4).
//!   inkboard-f1 bookmark <path> <out.bin>   create a bookmark, print the file identity
//!   inkboard-f1 resolve <bookmark.bin>      resolve without UI or mounting, print path + stale
//!   inkboard-f1 lookup <volumeUuid> <fileId> find the file by id with fsgetpath, or offline/missing
//!   inkboard-f1 replace <orig> <new>        NSFileManager replaceItemAtURL (Cocoa safe save)
//!   inkboard-f1 track <path>                set UF_TRACKED, print the APFS document id
use std::ffi::{c_char, CStr, CString};
use std::os::darwin::fs::MetadataExt as _;
use std::os::unix::fs::MetadataExt;

use objc2::rc::Retained;
use objc2::runtime::{AnyObject, Bool};
use objc2_foundation::{
    NSData, NSFileManager, NSFileManagerItemReplacementOptions, NSNumber, NSString, NSURLBookmarkCreationOptions, NSURLBookmarkResolutionOptions,
    NSURLDocumentIdentifierKey, NSURLVolumeUUIDStringKey, NSVolumeEnumerationOptions, NSURL,
};

extern "C" {
    // <sys/fsgetpath.h>; not in the libc crate.
    fn fsgetpath(buf: *mut c_char, size: usize, fsid: *mut libc::fsid_t, obj_id: u64) -> isize;
}

fn volume_uuid(url: &NSURL) -> Option<String> {
    let mut value: Option<Retained<AnyObject>> = None;
    unsafe { url.getResourceValue_forKey_error(&mut value, NSURLVolumeUUIDStringKey) }.ok()?;
    Some(value?.downcast::<NSString>().ok()?.to_string())
}

fn bookmark(path: &str, out: &str) -> Result<String, String> {
    let url = NSURL::fileURLWithPath(&NSString::from_str(path));
    let data = url
        .bookmarkDataWithOptions_includingResourceValuesForKeys_relativeToURL_error(
            NSURLBookmarkCreationOptions(0),
            None,
            None,
        )
        .map_err(|e| e.localizedDescription().to_string())?;
    std::fs::write(out, data.to_vec()).map_err(|e| e.to_string())?;
    let meta = std::fs::metadata(path).map_err(|e| e.to_string())?;
    Ok(format!(
        r#"{{"bookmarkBytes":{},"volumeUuid":"{}","fileId":{},"size":{},"mtime":{}}}"#,
        data.len(),
        volume_uuid(&url).unwrap_or_default(),
        meta.ino(),
        meta.size(),
        meta.mtime()
    ))
}

fn resolve(file: &str) -> Result<String, String> {
    let bytes = std::fs::read(file).map_err(|e| e.to_string())?;
    let data = NSData::with_bytes(&bytes);
    let mut stale = Bool::NO;
    let opts = NSURLBookmarkResolutionOptions::WithoutUI | NSURLBookmarkResolutionOptions::WithoutMounting;
    let url = unsafe {
        NSURL::URLByResolvingBookmarkData_options_relativeToURL_bookmarkDataIsStale_error(&data, opts, None, &mut stale)
    }
    .map_err(|e| format!("{} (code {})", e.localizedDescription(), e.code()))?;
    let path = url.path().map(|p| p.to_string()).unwrap_or_default();
    Ok(format!(r#"{{"path":"{}","stale":{}}}"#, path, stale.as_bool()))
}

/// Mount point of the mounted volume with this UUID, if any.
fn mount_for_uuid(uuid: &str) -> Option<String> {
    let fm = NSFileManager::defaultManager();
    let vols = fm.mountedVolumeURLsIncludingResourceValuesForKeys_options(None, NSVolumeEnumerationOptions(0))?;
    vols.iter()
        .find(|v| volume_uuid(v).as_deref() == Some(uuid))
        .and_then(|v| v.path().map(|p| p.to_string()))
}

fn lookup(uuid: &str, file_id: u64) -> String {
    let Some(mount) = mount_for_uuid(uuid) else {
        return r#"{"status":"offline"}"#.into();
    };
    let mut st: libc::statfs = unsafe { std::mem::zeroed() };
    let c = CString::new(mount.clone()).unwrap();
    if unsafe { libc::statfs(c.as_ptr(), &mut st) } != 0 {
        return r#"{"status":"missing","why":"statfs"}"#.into();
    }
    let mut buf = vec![0 as c_char; libc::PATH_MAX as usize];
    let n = unsafe { fsgetpath(buf.as_mut_ptr(), buf.len(), &mut st.f_fsid, file_id) };
    if n < 0 {
        let err = std::io::Error::last_os_error();
        return format!(r#"{{"status":"missing","mount":"{mount}","errno":"{err}"}}"#);
    }
    let path = unsafe { CStr::from_ptr(buf.as_ptr()) }.to_string_lossy();
    format!(r#"{{"status":"found","path":"{path}"}}"#)
}

fn replace(orig: &str, new: &str) -> Result<String, String> {
    let fm = NSFileManager::defaultManager();
    let o = NSURL::fileURLWithPath(&NSString::from_str(orig));
    let n = NSURL::fileURLWithPath(&NSString::from_str(new));
    fm.replaceItemAtURL_withItemAtURL_backupItemName_options_resultingItemURL_error(
        &o,
        &n,
        None,
        NSFileManagerItemReplacementOptions(0),
        None,
    )
    .map_err(|e| e.localizedDescription().to_string())?;
    Ok(r#"{"replaced":true}"#.into())
}

fn track(path: &str) -> Result<String, String> {
    let c = CString::new(path).unwrap();
    let meta = std::fs::metadata(path).map_err(|e| e.to_string())?;
    let flags = meta.st_flags() | libc::UF_TRACKED;
    if unsafe { libc::chflags(c.as_ptr(), flags) } != 0 {
        return Err(std::io::Error::last_os_error().to_string());
    }
    let url = NSURL::fileURLWithPath(&NSString::from_str(path));
    let mut value: Option<Retained<AnyObject>> = None;
    unsafe { url.getResourceValue_forKey_error(&mut value, NSURLDocumentIdentifierKey) }
        .map_err(|e| e.localizedDescription().to_string())?;
    let doc_id = value.and_then(|v| v.downcast::<NSNumber>().ok()).map(|n| n.as_u64());
    Ok(format!(r#"{{"docId":{},"fileId":{}}}"#, doc_id.map_or("null".into(), |d| d.to_string()), meta.ino()))
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let out = match args.get(1).map(String::as_str) {
        Some("bookmark") if args.len() == 4 => bookmark(&args[2], &args[3]),
        Some("resolve") if args.len() == 3 => resolve(&args[2]),
        Some("replace") if args.len() == 4 => replace(&args[2], &args[3]),
        Some("track") if args.len() == 3 => track(&args[2]),
        Some("lookup") if args.len() == 4 => Ok(lookup(&args[2], args[3].parse().expect("fileId"))),
        _ => Err("usage: bookmark <path> <out> | resolve <bin> | lookup <uuid> <fileId> | replace <orig> <new> | track <path>".into()),
    };
    match out {
        Ok(s) => println!("{s}"),
        Err(e) => {
            println!(r#"{{"error":"{}"}}"#, e.replace('"', "'"));
            std::process::exit(1);
        }
    }
}
