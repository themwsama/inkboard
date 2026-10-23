//! The records of `links.json` (03 §10) and the values the link commands return (02 §6).
use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// What a file is, from its magic bytes (07 §1).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LinkKind {
    Image,
    Pdf,
    Docx,
    Other,
}

impl LinkKind {
    /// Locate… accepts an image for an image item and a document for a file card (01 §12.2).
    pub fn same_family(self, other: LinkKind) -> bool {
        (self == LinkKind::Image) == (other == LinkKind::Image)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Ok,
    Missing,
    Offline,
}

/// Volume, file id (inode), size and modification time of a linked file.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Identity {
    #[serde(default)]
    pub volume_uuid: Option<String>,
    #[serde(default)]
    pub file_id: u64,
    #[serde(default)]
    pub size: u64,
    #[serde(default)]
    pub mtime: String,
}

impl Identity {
    pub fn same_content(&self, other: &Identity) -> bool {
        self.size == other.size && self.mtime == other.mtime
    }

    pub fn same_file(&self, other: &Identity) -> bool {
        self.volume_uuid.is_some() && self.volume_uuid == other.volume_uuid && self.file_id == other.file_id
    }
}

/// Files generated from the original, all inside the inkboard's `assets/`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Derived {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preview: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub converted: Option<String>,
    /// A Word document drawn as PDF pages, which the board shows.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pages: Option<String>,
    /// The Word document could not be drawn; tried again only when the file changes.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub pages_failed: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkEntry {
    pub name: String,
    pub kind: LinkKind,
    pub path: String,
    #[serde(default)]
    pub rel_path: Option<String>,
    /// Base64 `NSURL` bookmark data.
    #[serde(default)]
    pub bookmark: Option<String>,
    #[serde(default)]
    pub identity: Identity,
    #[serde(default)]
    pub derived: Derived,
    pub status: Status,
    #[serde(default)]
    pub added_at: String,
    #[serde(default)]
    pub resolved_at: String,
}

/// `links.json`. Entries that do not parse are kept as they are, so a save never drops them.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct LinksFile {
    pub links: BTreeMap<String, LinkEntry>,
    pub unparsed: BTreeMap<String, Value>,
}

/// The source link record a copied item carries on the clipboard (07 §4).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkRecord {
    pub name: String,
    pub kind: LinkKind,
    pub path: String,
    #[serde(default)]
    pub bookmark: Option<String>,
    #[serde(default)]
    pub identity: Identity,
}

impl From<&LinkEntry> for LinkRecord {
    fn from(entry: &LinkEntry) -> Self {
        Self {
            name: entry.name.clone(),
            kind: entry.kind,
            path: entry.path.clone(),
            bookmark: entry.bookmark.clone(),
            identity: entry.identity.clone(),
        }
    }
}

/// What `link_add` returns. The file is not copied.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkRef {
    pub link_id: String,
    pub kind: LinkKind,
    pub name: String,
    pub size: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text_path: Option<String>,
    pub status: Status,
}

/// The state of one linked file (`linkId`) or generated file (`assetPath`), from `link_resolve`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileStatus {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub link_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub asset_path: Option<String>,
    pub status: Status,
    /// The current or last known location, with `~` for the home folder.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub location: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<LinkKind>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size: Option<u64>,
    /// Natural size of a relocated image, so its items take the new aspect ratio.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
}

/// A generated file inside the inkboard, from `asset_save` or `asset_copy`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetRef {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub mime_type: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
}

/// Link ids are `l_` and lowercase hex; anything else is refused, so an id can never be a path.
pub fn is_link_id(id: &str) -> bool {
    id.strip_prefix("l_").is_some_and(|hex| {
        (4..=32).contains(&hex.len()) && hex.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
    })
}

pub fn new_link_id(taken: impl Fn(&str) -> bool) -> String {
    loop {
        let id = format!("l_{}", &uuid::Uuid::new_v4().simple().to_string()[..8]);
        if !taken(&id) {
            return id;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn link_ids_are_short_lowercase_hex() {
        assert!(is_link_id("l_3f2a"));
        assert!(is_link_id(&new_link_id(|_| false)));
        for bad in ["", "l_", "l_xyz1", "l_3F2A", "../etc", "l_3f2a/..", "k_3f2a"] {
            assert!(!is_link_id(bad), "{bad}");
        }
    }

    #[test]
    fn new_ids_avoid_taken_ones() {
        let calls = std::cell::Cell::new(0);
        let id = new_link_id(|_| {
            calls.set(calls.get() + 1);
            calls.get() < 3
        });
        assert!(is_link_id(&id));
        assert_eq!(calls.get(), 3);
    }

    #[test]
    fn kind_families() {
        assert!(LinkKind::Pdf.same_family(LinkKind::Docx));
        assert!(LinkKind::Other.same_family(LinkKind::Pdf));
        assert!(!LinkKind::Image.same_family(LinkKind::Pdf));
        assert!(LinkKind::Image.same_family(LinkKind::Image));
    }

    #[test]
    fn same_file_needs_a_volume() {
        let a = Identity { volume_uuid: None, file_id: 7, ..Default::default() };
        assert!(!a.same_file(&a.clone()));
        let b = Identity { volume_uuid: Some("V".into()), file_id: 7, ..Default::default() };
        assert!(b.same_file(&b.clone()));
    }
}
