//! Validates `config/features.json` (the build-time feature defaults) and embeds it in the core.
use std::{env, fs, path::PathBuf};

const FEATURE_KEYS: [&str; 7] =
    ["chat", "mcpCanvasTools", "youtubeImport", "whisperFallback", "fileImport", "search", "export"];

fn main() {
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR"));
    let features_path = manifest_dir.join("../config/features.json");
    println!("cargo:rerun-if-changed={}", features_path.display());

    let text = fs::read_to_string(&features_path).expect("config/features.json is readable");
    let value: serde_json::Value = serde_json::from_str(&text).expect("config/features.json is valid JSON");
    let object = value.as_object().expect("config/features.json is an object");
    for key in FEATURE_KEYS {
        let flag = object.get(key).unwrap_or_else(|| panic!("config/features.json lacks \"{key}\""));
        assert!(flag.is_boolean(), "config/features.json: \"{key}\" must be true or false");
    }
    for key in object.keys() {
        assert!(FEATURE_KEYS.contains(&key.as_str()), "config/features.json: unknown flag \"{key}\"");
    }

    let out = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR")).join("features.json");
    fs::write(out, text).expect("write OUT_DIR/features.json");

    tauri_build::build();
}
