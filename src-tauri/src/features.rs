//! Feature flags: build-time defaults from `config/features.json`, user overrides from settings,
//! then dependency rules (09 §4). The core computes the effective set once at launch.
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::error::{AppError, AppResult};

const DEFAULTS_JSON: &str = include_str!(concat!(env!("OUT_DIR"), "/features.json"));

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Feature {
    Chat,
    McpCanvasTools,
    YoutubeImport,
    WhisperFallback,
    FileImport,
    Search,
    Export,
}

impl Feature {
    pub const ALL: [Feature; 7] = [
        Feature::Chat,
        Feature::McpCanvasTools,
        Feature::YoutubeImport,
        Feature::WhisperFallback,
        Feature::FileImport,
        Feature::Search,
        Feature::Export,
    ];

    pub fn key(self) -> &'static str {
        match self {
            Feature::Chat => "chat",
            Feature::McpCanvasTools => "mcpCanvasTools",
            Feature::YoutubeImport => "youtubeImport",
            Feature::WhisperFallback => "whisperFallback",
            Feature::FileImport => "fileImport",
            Feature::Search => "search",
            Feature::Export => "export",
        }
    }

    fn from_key(key: &str) -> Option<Feature> {
        Feature::ALL.into_iter().find(|f| f.key() == key)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeatureSet {
    pub chat: bool,
    pub mcp_canvas_tools: bool,
    pub youtube_import: bool,
    pub whisper_fallback: bool,
    pub file_import: bool,
    pub search: bool,
    pub export: bool,
}

impl FeatureSet {
    pub fn all_on() -> Self {
        Self::uniform(true)
    }

    pub fn all_off() -> Self {
        Self::uniform(false)
    }

    fn uniform(on: bool) -> Self {
        Self {
            chat: on,
            mcp_canvas_tools: on,
            youtube_import: on,
            whisper_fallback: on,
            file_import: on,
            search: on,
            export: on,
        }
    }

    /// The build-time defaults. `build.rs` already validated the file.
    pub fn defaults() -> Self {
        serde_json::from_str(DEFAULTS_JSON).expect("config/features.json validated by build.rs")
    }

    pub fn is_on(&self, feature: Feature) -> bool {
        match feature {
            Feature::Chat => self.chat,
            Feature::McpCanvasTools => self.mcp_canvas_tools,
            Feature::YoutubeImport => self.youtube_import,
            Feature::WhisperFallback => self.whisper_fallback,
            Feature::FileImport => self.file_import,
            Feature::Search => self.search,
            Feature::Export => self.export,
        }
    }

    fn with(self, feature: Feature, on: bool) -> Self {
        let mut next = self;
        match feature {
            Feature::Chat => next.chat = on,
            Feature::McpCanvasTools => next.mcp_canvas_tools = on,
            Feature::YoutubeImport => next.youtube_import = on,
            Feature::WhisperFallback => next.whisper_fallback = on,
            Feature::FileImport => next.file_import = on,
            Feature::Search => next.search = on,
            Feature::Export => next.export = on,
        }
        next
    }

    /// Defaults, then overrides, then dependency rules. Unknown keys and non-boolean values are
    /// ignored and logged.
    pub fn effective(defaults: FeatureSet, overrides: &Map<String, Value>) -> FeatureSet {
        let merged =
            overrides.iter().fold(defaults, |set, (key, value)| match (Feature::from_key(key), value.as_bool()) {
                (Some(feature), Some(on)) => set.with(feature, on),
                (None, _) => {
                    tracing::warn!(key, "ignoring unknown feature override");
                    set
                }
                (Some(_), None) => {
                    tracing::warn!(key, "ignoring non-boolean feature override");
                    set
                }
            });
        merged.apply_dependencies()
    }

    fn apply_dependencies(self) -> FeatureSet {
        let mut next = self;
        if !next.chat {
            next.mcp_canvas_tools = false;
        }
        if !next.youtube_import {
            next.whisper_fallback = false;
        }
        next
    }

    /// Gated commands call this first; a disabled feature returns `feature_disabled`.
    pub fn require(&self, feature: Feature) -> AppResult<()> {
        if self.is_on(feature) {
            Ok(())
        } else {
            Err(AppError::new("feature_disabled", format!("The {} feature is turned off", feature.key())))
        }
    }

    /// The 9 states under test: all on, all off, and each flag off alone (09 §4.2).
    pub fn test_states() -> Vec<(String, FeatureSet)> {
        let singles = Feature::ALL.into_iter().map(|f| {
            let state = FeatureSet::all_on().with(f, false).apply_dependencies();
            (format!("{}-off", f.key()), state)
        });
        [("all-on".to_string(), FeatureSet::all_on()), ("all-off".to_string(), FeatureSet::all_off())]
            .into_iter()
            .chain(singles)
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rstest::rstest;
    use serde_json::json;

    fn overrides(value: Value) -> Map<String, Value> {
        value.as_object().cloned().unwrap()
    }

    #[test]
    fn defaults_load_from_config_and_are_all_on() {
        assert_eq!(FeatureSet::defaults(), FeatureSet::all_on());
    }

    #[test]
    fn overrides_apply() {
        let set = FeatureSet::effective(FeatureSet::all_on(), &overrides(json!({ "search": false })));
        assert!(!set.search);
        assert!(set.chat);
    }

    #[test]
    fn unknown_keys_and_non_booleans_are_ignored() {
        let set = FeatureSet::effective(FeatureSet::all_on(), &overrides(json!({ "warp": false, "export": "no" })));
        assert_eq!(set, FeatureSet::all_on());
    }

    #[test]
    fn chat_off_forces_mcp_canvas_tools_off() {
        let set = FeatureSet::effective(FeatureSet::all_on(), &overrides(json!({ "chat": false })));
        assert!(!set.mcp_canvas_tools);
    }

    #[test]
    fn youtube_off_forces_whisper_off() {
        let set = FeatureSet::effective(FeatureSet::all_on(), &overrides(json!({ "youtubeImport": false })));
        assert!(!set.whisper_fallback);
    }

    #[test]
    fn nine_test_states() {
        let states = FeatureSet::test_states();
        assert_eq!(states.len(), 9);
        assert!(!states.iter().find(|(n, _)| n == "chat-off").unwrap().1.mcp_canvas_tools);
    }

    #[rstest]
    #[case(Feature::Chat)]
    #[case(Feature::McpCanvasTools)]
    #[case(Feature::YoutubeImport)]
    #[case(Feature::WhisperFallback)]
    #[case(Feature::FileImport)]
    #[case(Feature::Search)]
    #[case(Feature::Export)]
    fn require_follows_every_state(#[case] feature: Feature) {
        for (name, state) in FeatureSet::test_states() {
            let result = state.require(feature);
            assert_eq!(result.is_ok(), state.is_on(feature), "{name}");
            if let Err(err) = result {
                assert_eq!(err.code, "feature_disabled");
            }
        }
    }
}
