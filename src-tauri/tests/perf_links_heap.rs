//! Perf smoke (09 §5.1): resolving 500 links retains no memory once it finishes.
//! One test per file: dhat allows one profiler per process.
mod common;

use common::links_fixture::{links_fixture, LINKS};

#[global_allocator]
static ALLOC: dhat::Alloc = dhat::Alloc;

const RETAINED_LIMIT: usize = 64 * 1024;

#[test]
fn resolving_500_links_retains_no_memory() {
    let f = links_fixture();
    let _profiler = dhat::Profiler::builder().testing().build();
    let before = dhat::HeapStats::get();
    drop(f.core.link_resolve(&f.ws, None, None).unwrap());
    let after = dhat::HeapStats::get();
    let retained = after.curr_bytes.saturating_sub(before.curr_bytes);
    println!("resolve x{LINKS}: peak {} KB, retained {} KB", after.max_bytes / 1024, retained / 1024);
    dhat::assert!(retained <= RETAINED_LIMIT, "retained heap {retained} B over {RETAINED_LIMIT} B");
}
