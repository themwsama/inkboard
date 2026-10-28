//! Files copied in Finder: the webview's paste event carries their names but not their paths,
//! so a file paste reads the paths from the general pasteboard (07 §1).
#[cfg(target_os = "macos")]
use objc2::rc::autoreleasepool;
#[cfg(target_os = "macos")]
use objc2_app_kit::{NSPasteboard, NSPasteboardTypeFileURL};
#[cfg(target_os = "macos")]
use objc2_foundation::{NSString, NSURL};

/// Without AppKit there is no general pasteboard to read.
#[cfg(not(target_os = "macos"))]
pub fn file_paths() -> Vec<String> {
    Vec::new()
}

/// The paths of the file URLs on the general pasteboard, in order.
#[cfg(target_os = "macos")]
pub fn file_paths() -> Vec<String> {
    autoreleasepool(|_| {
        let pasteboard = NSPasteboard::generalPasteboard();
        let Some(items) = pasteboard.pasteboardItems() else { return Vec::new() };
        items
            .iter()
            // SAFETY: NSPasteboardTypeFileURL is an AppKit constant.
            .filter_map(|item| item.stringForType(unsafe { NSPasteboardTypeFileURL }))
            .filter_map(|url| file_url_path(&url))
            .collect()
    })
}

#[cfg(target_os = "macos")]
fn file_url_path(url: &NSString) -> Option<String> {
    let url = NSURL::URLWithString(url)?;
    if !url.isFileURL() {
        return None;
    }
    // Finder copies file reference URLs (file:///.file/id=…); resolve them to a path URL.
    let url = url.filePathURL().unwrap_or(url);
    Some(url.path()?.to_string())
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    #[test]
    fn file_urls_become_paths_and_other_urls_are_ignored() {
        assert_eq!(
            file_url_path(&NSString::from_str("file:///Users/me/a%20b.pdf")).as_deref(),
            Some("/Users/me/a b.pdf")
        );
        assert_eq!(file_url_path(&NSString::from_str("https://example.com/a.pdf")), None);
    }
}
