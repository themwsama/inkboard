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
/// Enough saves that a leaked 500 KB snapshot per save passes the retained limit several times over.
const SAVES: u64 = 8;
/// About 3 KB of text per shape: the board stays 500 KB with ~150 shapes, not ~1000 tiny ones.
/// dhat captures a backtrace per allocation, which is slow on macOS, so the allocation count, not
/// the byte count, sets this test's run time.
const WORDS_PER_SHAPE: usize = 400;
/// A save holds the snapshot, its JSON text and the backup copy: a few multiples of one board.
const PEAK_LIMIT: usize = 12 * MB;
/// After the saves the core keeps the last saved bytes of the tab (so an unchanged save is skipped)
/// and the watcher's hashes. dhat does not see the warm-up copy being freed, so the retained bound
/// is one saved board file plus this much for workspace and watcher state.
const RETAINED_STATE: usize = 256 * 1024;
/// Keeps the profiled loop fast; also catches a save path that starts allocating per character.
const ALLOCATION_LIMIT: u64 = 400_000;
/// The watcher reads each saved file once (150 ms debounce) to filter self-writes. On a loaded machine
/// that read can still hold a board's bytes for a while, so the heap is polled until it settles.
const SETTLE_POLL: std::time::Duration = std::time::Duration::from_millis(250);
const SETTLE_MAX: std::time::Duration = std::time::Duration::from_secs(15);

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
    let text = format!("save {seed} ").repeat(WORDS_PER_SHAPE);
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
    let file_bytes = std::fs::read_dir(root.join("Perf/tabs"))
        .unwrap()
        .filter_map(|entry| entry.ok()?.metadata().ok())
        .map(|meta| meta.len() as usize)
        .max()
        .unwrap();
    let retained_limit = file_bytes + RETAINED_STATE;
    // A read still in flight is not a leak: wait for the heap to come under the bound. A real leak
    // never does, and fails after SETTLE_MAX.
    let deadline = std::time::Instant::now() + SETTLE_MAX;
    let mut after = dhat::HeapStats::get();
    while after.curr_bytes.saturating_sub(before.curr_bytes) > retained_limit && std::time::Instant::now() < deadline {
        std::thread::sleep(SETTLE_POLL);
        after = dhat::HeapStats::get();
    }
    let peak = after.max_bytes;
    let retained = after.curr_bytes.saturating_sub(before.curr_bytes);
    let blocks = after.total_blocks - before.total_blocks;
    println!("save x{SAVES}: peak {} KB, retained {} KB, {blocks} allocations", peak / 1024, retained / 1024);
    dhat::assert!(peak <= PEAK_LIMIT, "peak heap {peak} B over {PEAK_LIMIT} B");
    dhat::assert!(retained <= retained_limit, "retained heap {retained} B over {retained_limit} B");
    dhat::assert!(blocks <= ALLOCATION_LIMIT, "{blocks} allocations over {ALLOCATION_LIMIT}: the test got slow");
}
