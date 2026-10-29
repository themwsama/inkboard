//! The app binary's `--agent-edit-guard <folder>` mode: a Claude Code `PreToolUse` hook that denies
//! a file change outside the inkboard folder (05 §2).
//!
//! Claude runs with `bypassPermissions` because its own check refuses every edit under a folder
//! whose name ends in a dot (such as `/Users/name./`) and no allow rule or hook overrides it. This
//! hook keeps what `acceptEdits` gave: changes inside the inkboard only.
use std::io::Read;
use std::path::{Component, Path, PathBuf};

use serde_json::{json, Value};

pub const FLAG: &str = "--agent-edit-guard";
/// The Claude tools that change files; the hook runs for these only.
pub const MATCHER: &str = "Edit|Write|MultiEdit|NotebookEdit";
const DENIED: &str = "Only files inside this inkboard can be changed.";

/// Reads the hook event from stdin and prints a deny for a change outside `root`. Always exits 0:
/// a hook that fails would let Claude go on, so every failure is a printed deny instead.
pub fn run(root: Option<&std::ffi::OsStr>) -> i32 {
    let mut input = String::new();
    let event = std::io::stdin().read_to_string(&mut input).ok().and_then(|_| serde_json::from_str(&input).ok());
    let verdict = match (root, event) {
        (Some(root), Some(event)) => verdict(Path::new(root), &event),
        _ => Some(deny()),
    };
    if let Some(verdict) = verdict {
        println!("{verdict}");
    }
    0
}

/// `None` lets the change through; `Some` is the deny to print.
pub fn verdict(root: &Path, event: &Value) -> Option<Value> {
    let input = &event["tool_input"];
    let path = input["file_path"].as_str().or_else(|| input["notebook_path"].as_str());
    match path {
        Some(path) if is_inside(root, Path::new(path)) => None,
        _ => Some(deny()),
    }
}

fn deny() -> Value {
    json!({
        "hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": "deny",
            "permissionDecisionReason": DENIED,
        }
    })
}

/// Whether `path` (relative paths are taken from `root`) lands inside `root` once symlinks and `..`
/// are resolved, and outside its `.claude` folder, whose settings could add hooks to later runs. A
/// file that does not exist yet is judged by its nearest existing folder.
pub fn is_inside(root: &Path, path: &Path) -> bool {
    let Ok(root) = root.canonicalize() else {
        return false;
    };
    resolved(&root.join(path)).is_some_and(|real| real.starts_with(&root) && !real.starts_with(root.join(".claude")))
}

/// The real path, resolved by the file system from the nearest existing folder, so a `..` after a
/// symlink climbs from where the symlink points. A `..` among the parts that do not exist yet is refused.
fn resolved(path: &Path) -> Option<PathBuf> {
    let parts: Vec<Component> = path.components().collect();
    let (real, rest) = (0..=parts.len())
        .rev()
        .find_map(|at| Some((parts[..at].iter().collect::<PathBuf>().canonicalize().ok()?, &parts[at..])))?;
    rest.iter().try_fold(real, |acc, part| match part {
        Component::Normal(name) => Some(acc.join(name)),
        Component::CurDir => Some(acc),
        _ => None,
    })
}

/// The `--settings` JSON that installs the hook, run by `binary` for `root`.
pub fn settings(binary: &Path, root: &Path) -> String {
    let command = [binary.as_os_str().to_string_lossy(), FLAG.into(), root.as_os_str().to_string_lossy()]
        .iter()
        .map(|word| shell_quoted(word))
        .collect::<Vec<_>>()
        .join(" ");
    // The guard always exits 0. Any other status means it never ran (the app moved, say), and Claude
    // goes on after a hook error unless the status is 2, so that case blocks the change.
    let command = format!("{command} || exit 2");
    json!({ "hooks": { "PreToolUse": [{ "matcher": MATCHER, "hooks": [{ "type": "command", "command": command }] }] } })
        .to_string()
}

/// One word for `sh`: single-quoted, with each `'` closed, escaped and reopened.
fn shell_quoted(word: &str) -> String {
    format!("'{}'", word.replace('\'', r"'\''"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn event(path: &str) -> Value {
        json!({ "tool_name": "Edit", "tool_input": { "file_path": path } })
    }

    #[test]
    fn changes_inside_the_folder_pass_and_outside_are_denied() {
        let dir = tempfile::tempdir().unwrap();
        // The trailing dot is the folder name Claude's own check refuses.
        let root = dir.path().join("name.").join("Physics");
        std::fs::create_dir_all(root.join("tabs")).unwrap();
        std::fs::write(root.join("tabs/one.md"), "x").unwrap();
        let inside = [root.join("tabs/one.md"), root.join("tabs/new.md"), root.join("new/deep/file.md")];
        for path in inside {
            assert!(verdict(&root, &event(path.to_str().unwrap())).is_none(), "{path:?}");
        }
        assert!(verdict(&root, &event("tabs/relative.md")).is_none());
        let outside = [
            dir.path().join("name./other.md"),
            root.join("../Physics-copy/x.md"),
            root.join("tabs/../../x.md"),
            PathBuf::from("/etc/hosts"),
        ];
        for path in outside {
            let denied = verdict(&root, &event(path.to_str().unwrap())).expect("denied");
            assert_eq!(denied["hookSpecificOutput"]["permissionDecision"], "deny", "{path:?}");
        }
        assert!(verdict(&root, &event("../escape.md")).is_some());
    }

    #[test]
    fn a_symlink_out_of_the_folder_is_denied() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("Physics");
        let elsewhere = dir.path().join("elsewhere");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::create_dir_all(&elsewhere).unwrap();
        std::os::unix::fs::symlink(&elsewhere, root.join("link")).unwrap();
        assert!(!is_inside(&root, &root.join("link/x.md")));
        // `..` climbs from where the symlink points, as the file system resolves it.
        std::fs::create_dir_all(elsewhere.join("deep")).unwrap();
        std::os::unix::fs::symlink(elsewhere.join("deep"), root.join("deeplink")).unwrap();
        assert!(!is_inside(&root, &root.join("deeplink/../x.md")));
        assert!(!is_inside(&root, &root.join("deeplink/../../Physics-copy/x.md")));
        assert!(!is_inside(&root, &root.join("new-folder/../../x.md")));
    }

    #[test]
    fn claude_settings_in_the_folder_cannot_be_changed() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("Physics");
        std::fs::create_dir_all(&root).unwrap();
        assert!(!is_inside(&root, Path::new(".claude/settings.json")));
        assert!(!is_inside(&root, &root.join("tabs/../.claude/settings.local.json")));
        assert!(is_inside(&root, Path::new(".claudette/notes.md")));
    }

    #[test]
    fn a_guard_that_cannot_run_blocks_the_change() {
        let settings: Value = serde_json::from_str(&settings(Path::new("/gone/inkboard"), Path::new("/tmp"))).unwrap();
        let command = settings["hooks"]["PreToolUse"][0]["hooks"][0]["command"].as_str().unwrap().to_string();
        let status = std::process::Command::new("sh").arg("-c").arg(&command).status().unwrap();
        assert_eq!(status.code(), Some(2));
    }

    #[test]
    fn an_event_without_a_path_or_a_missing_folder_is_denied() {
        let dir = tempfile::tempdir().unwrap();
        assert!(verdict(dir.path(), &json!({ "tool_input": {} })).is_some());
        assert!(verdict(&dir.path().join("gone"), &event("x.md")).is_some());
        let notebook = json!({ "tool_input": { "notebook_path": dir.path().join("a.ipynb") } });
        assert!(verdict(dir.path(), &notebook).is_none());
    }

    #[test]
    fn the_settings_quote_every_word_of_the_hook_command() {
        let settings: Value =
            serde_json::from_str(&settings(Path::new("/Apps/Ink board.app/inkboard"), Path::new("/Users/o'neil./N")))
                .unwrap();
        let hook = &settings["hooks"]["PreToolUse"][0];
        assert_eq!(hook["matcher"], MATCHER);
        assert_eq!(
            hook["hooks"][0]["command"],
            r#"'/Apps/Ink board.app/inkboard' '--agent-edit-guard' '/Users/o'\''neil./N' || exit 2"#
        );
    }
}
