//! Tab files `tabs/<slug>.board.json` (03 §5): load, save, backups.
pub mod history;
pub mod load;
pub mod save;

use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const BOARD_VERSION: u32 = 1;

/// A tab file. `tldraw` is the tldraw document snapshot, or `null` for a tab the UI has not filled yet
/// (a new tab, or the Welcome tab), in which case `template` names the starting content.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardFile {
    pub version: u32,
    pub tab_id: String,
    pub rev: u64,
    pub saved_at: String,
    pub tldraw: Value,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub template: Option<String>,
}

impl BoardFile {
    pub fn blank(tab_id: &str, template: &str) -> Self {
        Self {
            version: BOARD_VERSION,
            tab_id: tab_id.to_string(),
            rev: 0,
            saved_at: now_iso(),
            tldraw: Value::Null,
            template: Some(template.to_string()),
        }
    }

    pub fn with_snapshot(tab_id: &str, rev: u64, snapshot: Value) -> Self {
        Self {
            version: BOARD_VERSION,
            tab_id: tab_id.to_string(),
            rev,
            saved_at: now_iso(),
            tldraw: snapshot,
            template: None,
        }
    }
}

pub fn now_iso() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}
