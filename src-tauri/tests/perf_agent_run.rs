//! Perf smoke (09 §5.2), agent run: fake-agent runs leave no child process and keep no heap.
//! One test per file: dhat allows one profiler per process.
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use inkboard_lib::agents::discovery::AgentEnv;
use inkboard_lib::agents::prompt::ChatContext;
use inkboard_lib::core::Core;
use inkboard_lib::error::AppResult;
use inkboard_lib::events::EventSink;
use inkboard_lib::trash::Trasher;
use serde_json::{json, Value};

#[global_allocator]
static ALLOC: dhat::Alloc = dhat::Alloc;

const KB: usize = 1024;
const RUNS: usize = 5;
/// A run holds its reply, the stream lines and the event payloads: well under a megabyte.
const PEAK_LIMIT: usize = 4 * 1024 * KB;
/// After the runs only bookkeeping may stay (logging, thread-local buffers).
const RETAINED_LIMIT: usize = 256 * KB;
/// A hang detector, not a budget: a loaded CI runner can take several seconds for one fake run.
const RUN_DEADLINE: Duration = Duration::from_secs(30);

#[derive(Default)]
struct EndCounter(AtomicUsize);

impl EventSink for EndCounter {
    fn emit(&self, event: &str, payload: Value) {
        if event == "chat-delta" && payload["kind"] == "done" {
            self.0.fetch_add(1, Ordering::SeqCst);
        }
    }
}

struct NoTrash;

impl Trasher for NoTrash {
    fn trash(&self, _paths: &[PathBuf]) -> AppResult<()> {
        Ok(())
    }
}

fn child_processes() -> String {
    let out = std::process::Command::new("pgrep").args(["-P", &std::process::id().to_string()]).output().unwrap();
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

#[test]
fn fake_agent_runs_leave_no_process_and_no_heap() {
    let root_dir = tempfile::tempdir().unwrap();
    let support = tempfile::tempdir().unwrap();
    let root = root_dir.path().canonicalize().unwrap();
    std::fs::write(support.path().join("settings.json"), json!({ "rootFolder": root }).to_string()).unwrap();
    let sink = Arc::new(EndCounter::default());
    let core = Core::new(support.path(), Box::new(NoTrash), sink.clone());
    core.set_agent_env(AgentEnv::with_dirs(vec![Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/bin")]));
    let ws = core.workspace_create("Perf").unwrap().id;
    core.workspace_open(&ws).unwrap();
    let run_once = |expected: usize| {
        core.agent_send(&ws, "claude", "What's on my Lecture 1 tab?", &ChatContext::default()).unwrap();
        let start = Instant::now();
        while sink.0.load(Ordering::SeqCst) < expected {
            assert!(start.elapsed() < RUN_DEADLINE, "run {expected} did not end");
            std::thread::sleep(Duration::from_millis(20));
        }
    };
    run_once(1); // warm-up: history file, sessions file, thread pools

    let _profiler = dhat::Profiler::builder().testing().build();
    let before = dhat::HeapStats::get();
    for i in 2..=RUNS + 1 {
        run_once(i);
    }
    // The reader thread ends right after its last event; let it and the stderr thread exit.
    std::thread::sleep(Duration::from_millis(300));
    let after = dhat::HeapStats::get();
    let peak = after.max_bytes;
    let retained = after.curr_bytes.saturating_sub(before.curr_bytes);
    println!("agent run x{RUNS}: peak {} KB, retained {} KB", peak / KB, retained / KB);
    assert_eq!(child_processes(), "", "an agent process outlived its run");
    dhat::assert!(peak <= PEAK_LIMIT, "peak heap {peak} B over {PEAK_LIMIT} B");
    dhat::assert!(retained <= RETAINED_LIMIT, "retained heap {retained} B over {RETAINED_LIMIT} B");
}
