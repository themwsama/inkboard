//! Perf smoke (09 §5.2): `dhat` heap checks for the core's save path. Peak and retained bytes are
//! bounded so a regression that copies the board too often, or keeps old snapshots, fails here.
//! One test per file: dhat allows one profiler per process.
use std::path::PathBuf;
use std::sync::Arc;

use inkboard_lib::core::Core;
use inkboard_lib::error::AppResult;
use inkboard_lib::events::EventSink;
use inkboard_lib::trash::Trasher;
use serde_json::{json, Map, Value};

#[global_allocator]
static ALLOC: dhat::Alloc = dhat::Alloc;

const MB: usize = 1024 * 1024;
/// 09 §5.1 uses 500 KB tabs for the tab-switch budget; saves use the same size.
const BOARD_BYTES: usize = 500 * 1024;
const SAVES: u64 = 20;
/// A save holds the snapshot, its JSON text and the backup copy: a few multiples of one board.
const PEAK_LIMIT: usize = 12 * MB;
/// After the saves only the open workspace and watcher state may stay allocated.
const RETAINED_LIMIT: usize = MB;
/// Longer than the watcher's 150 ms debounce plus a file read under load.
const WATCHER_SETTLE: std::time::Duration = std::time::Duration::from_millis(1500);

struct NullSink;

impl EventSink for NullSink {
    fn emit(&self, _event: &str, _payload: Value) {}
}

struct NoTrash;

impl Trasher for NoTrash {
    fn trash(&self, _paths: &[PathBuf]) -> AppResult<()> {
        Ok(())
    }
}

/// A snapshot of about `bytes` bytes: text shapes with a paragraph each.
fn board(bytes: usize, seed: u64) -> Value {
    let text = format!("save {seed} ").repeat(40);
    let mut store = Map::new();
    let mut i = 0;
    while store.len() * (text.len() + 200) < bytes {
        let id = format!("shape:s{i}");
        store.insert(id.clone(), json!({
            "typeName": "shape", "id": id, "type": "text", "x": i, "y": 0, "parentId": "page:page",
            "props": { "richText": { "type": "doc", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": text }] }] } }
        }));
        i += 1;
    }
    json!({ "schema": { "schemaVersion": 2 }, "store": store })
}

#[test]
fn repeated_saves_of_a_large_board_keep_peak_and_retained_heap_bounded() {
    let root_dir = tempfile::tempdir().unwrap();
    let support = tempfile::tempdir().unwrap();
    let root = root_dir.path().canonicalize().unwrap();
    std::fs::write(support.path().join("settings.json"), json!({ "rootFolder": root }).to_string()).unwrap();
    let core = Core::new(support.path(), Box::new(NoTrash), Arc::new(NullSink));
    let ws = core.workspace_create("Perf").unwrap();
    let manifest = core.workspace_open(&ws.id).unwrap();
    let tab = manifest.tabs[0].id.clone();
    let boards: Vec<Value> = (0..2).map(|s| board(BOARD_BYTES, s)).collect();
    core.board_save(&ws.id, &tab, boards[0].clone(), 1).unwrap(); // warm-up: first backup, file created

    let _profiler = dhat::Profiler::builder().testing().build();
    let before = dhat::HeapStats::get();
    for rev in 2..=SAVES + 1 {
        core.board_save(&ws.id, &tab, boards[(rev % 2) as usize].clone(), rev).unwrap();
    }
    // The watcher reads each saved file once to filter self-writes; let it finish so a read still
    // in flight on a loaded machine is not counted as retained.
    std::thread::sleep(WATCHER_SETTLE);
    let after = dhat::HeapStats::get();
    let peak = after.max_bytes;
    let retained = after.curr_bytes.saturating_sub(before.curr_bytes);
    println!("save x{SAVES}: peak {} KB, retained {} KB", peak / 1024, retained / 1024);
    dhat::assert!(peak <= PEAK_LIMIT, "peak heap {peak} B over {PEAK_LIMIT} B");
    dhat::assert!(retained <= RETAINED_LIMIT, "retained heap {retained} B over {RETAINED_LIMIT} B");
}
