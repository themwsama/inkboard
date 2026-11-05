//! `settings.json` in Application Support (03 §3). Invalid values fall back to defaults and are logged.
use std::collections::HashSet;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::error::{AppError, AppResult};
use crate::features::FeatureSet;
use crate::paths;
use crate::workspace::atomic;

pub const SETTINGS_VERSION: u32 = 1;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Keymap {
    pub select: String,
    pub pen: String,
    pub eraser: String,
    pub text: String,
    pub shape: String,
    pub arrow: String,
    pub sheet: String,
}

impl Default for Keymap {
    fn default() -> Self {
        Self {
            select: "v".into(),
            pen: "p".into(),
            eraser: "e".into(),
            text: "t".into(),
            shape: "s".into(),
            arrow: "a".into(),
            sheet: "l".into(),
        }
    }
}

impl Keymap {
    fn keys(&self) -> [&str; 7] {
        [&self.select, &self.pen, &self.eraser, &self.text, &self.shape, &self.arrow, &self.sheet]
    }

    /// Single letters a–z, all different.
    pub fn validate(&self) -> AppResult<()> {
        let keys = self.keys();
        let valid = keys.iter().all(|k| k.len() == 1 && k.chars().all(|c| c.is_ascii_lowercase()));
        if !valid {
            return Err(AppError::invalid("Keys must be single letters a–z"));
        }
        let unique: HashSet<&&str> = keys.iter().collect();
        if unique.len() != keys.len() {
            return Err(AppError::invalid("Two tools can't share a key"));
        }
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub version: u32,
    pub root_folder: PathBuf,
    pub open_last_workspace: bool,
    pub last_workspace: Option<String>,
    /// Ids of the inkboards opened last, newest first (File → Open Recent); the core's, like `last_workspace`.
    pub recent_workspaces: Vec<String>,
    pub default_agent: String,
    pub allow_agent_shell: bool,
    pub keymap: Keymap,
    pub features: Map<String, Value>,
    pub whisper_model: String,
    pub yt_dlp_auto_update: bool,
    pub tour_seen: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            version: SETTINGS_VERSION,
            root_folder: paths::default_root(),
            open_last_workspace: true,
            last_workspace: None,
            recent_workspaces: Vec::new(),
            default_agent: "claude".into(),
            allow_agent_shell: false,
            keymap: Keymap::default(),
            features: Map::new(),
            whisper_model: "base.en".into(),
            yt_dlp_auto_update: true,
            tour_seen: false,
        }
    }
}

/// What `settings_get` returns: the settings plus the read-only effective feature set and root status.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsView {
    #[serde(flatten)]
    pub settings: Settings,
    pub effective_features: FeatureSet,
    pub root_ok: bool,
}

pub fn settings_path(app_support: &Path) -> PathBuf {
    app_support.join("settings.json")
}

/// Loads settings. A missing file yields defaults; malformed fields fall back one by one.
pub fn load(path: &Path) -> (Settings, bool) {
    let text = match std::fs::read_to_string(path) {
        Ok(text) => text,
        Err(_) => return (Settings::default(), true),
    };
    match serde_json::from_str::<Value>(&text) {
        Ok(value) => (from_value(value), false),
        Err(err) => {
            tracing::error!(error = %err, "settings.json is not valid JSON; using defaults");
            (Settings::default(), false)
        }
    }
}

fn pick<T: serde::de::DeserializeOwned>(map: &Map<String, Value>, key: &str) -> Option<T> {
    map.get(key).cloned().and_then(|v| serde_json::from_value(v).ok())
}

fn from_value(value: Value) -> Settings {
    let defaults = Settings::default();
    let Value::Object(map) = value else {
        tracing::error!("settings.json is not an object; using defaults");
        return defaults;
    };
    let settings = Settings {
        version: SETTINGS_VERSION,
        root_folder: pick(&map, "rootFolder").unwrap_or(defaults.root_folder.clone()),
        open_last_workspace: pick(&map, "openLastWorkspace").unwrap_or(defaults.open_last_workspace),
        last_workspace: pick(&map, "lastWorkspace").unwrap_or(None),
        recent_workspaces: crate::recent::sanitize(pick(&map, "recentWorkspaces").unwrap_or_default()),
        default_agent: pick(&map, "defaultAgent")
            .filter(|a: &String| a == "claude" || a == "codex")
            .unwrap_or(defaults.default_agent.clone()),
        allow_agent_shell: pick(&map, "allowAgentShell").unwrap_or(false),
        keymap: pick::<Keymap>(&map, "keymap").filter(|k| k.validate().is_ok()).unwrap_or_else(|| {
            if map.contains_key("keymap") {
                tracing::warn!("invalid keymap in settings.json; using defaults");
            }
            Keymap::default()
        }),
        features: pick(&map, "features").unwrap_or_default(),
        whisper_model: pick(&map, "whisperModel").unwrap_or(defaults.whisper_model.clone()),
        yt_dlp_auto_update: pick(&map, "ytDlpAutoUpdate").unwrap_or(true),
        tour_seen: pick(&map, "tourSeen").unwrap_or(false),
    };
    with_env_root(settings)
}

/// `INKBOARD_ROOT` overrides the saved root for this launch (development and tests).
fn with_env_root(settings: Settings) -> Settings {
    match std::env::var_os("INKBOARD_ROOT").filter(|v| !v.is_empty()) {
        Some(root) => Settings { root_folder: PathBuf::from(root), ..settings },
        None => settings,
    }
}

/// Validates a settings update from the UI.
pub fn validate(next: &Settings) -> AppResult<()> {
    next.keymap.validate()?;
    paths::check_writable_dir(&next.root_folder)?;
    if next.default_agent != "claude" && next.default_agent != "codex" {
        return Err(AppError::invalid("Unknown agent"));
    }
    Ok(())
}

pub fn save(path: &Path, settings: &Settings) -> AppResult<()> {
    atomic::write_json(path, settings).map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn missing_file_gives_defaults_and_first_launch() {
        let dir = tempfile::tempdir().unwrap();
        let (settings, first) = load(&dir.path().join("settings.json"));
        assert!(first);
        assert_eq!(settings.keymap, Keymap::default());
        assert!(settings.open_last_workspace);
        assert!(!settings.tour_seen);
    }

    #[test]
    fn round_trip() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let settings = Settings { tour_seen: true, root_folder: dir.path().to_path_buf(), ..Settings::default() };
        save(&path, &settings).unwrap();
        let (loaded, first) = load(&path);
        assert!(!first);
        assert!(loaded.tour_seen);
    }

    #[test]
    fn invalid_keymap_falls_back_to_defaults() {
        let bad = json!({ "keymap": { "select": "v", "pen": "v", "eraser": "e", "text": "t", "shape": "s", "arrow": "a", "sheet": "l" } });
        assert_eq!(from_value(bad).keymap, Keymap::default());
        let not_letter = json!({ "keymap": { "select": "1", "pen": "p", "eraser": "e", "text": "t", "shape": "s", "arrow": "a", "sheet": "l" } });
        assert_eq!(from_value(not_letter).keymap, Keymap::default());
    }

    #[test]
    fn invalid_fields_fall_back_one_by_one() {
        let s = from_value(json!({ "openLastWorkspace": "yes", "allowAgentShell": true, "defaultAgent": "gpt" }));
        assert!(s.open_last_workspace);
        assert!(s.allow_agent_shell);
        assert_eq!(s.default_agent, "claude");
    }

    #[test]
    fn duplicate_keys_are_rejected_on_update() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = Settings { root_folder: dir.path().to_path_buf(), ..Settings::default() };
        s.keymap.pen = "v".into();
        assert_eq!(validate(&s).unwrap_err().code, "invalid_input");
    }

    #[test]
    fn missing_root_is_rejected_on_update() {
        let s = Settings { root_folder: PathBuf::from("/definitely/not/here"), ..Settings::default() };
        assert_eq!(validate(&s).unwrap_err().code, "root_invalid");
    }
}
