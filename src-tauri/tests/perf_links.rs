//! Perf smoke (09 §5.1): resolve 500 links, half of them missing, within the budget.
//! Timed without dhat, whose allocator slows every allocation; `perf_links_heap.rs` checks memory.
mod common;

use std::time::{Duration, Instant};

use common::links_fixture::{links_fixture, LINKS};
use inkboard_lib::links::model::Status;

/// 200 ms budget, doubled in the fast tier for noise (09 §5.3).
const BUDGET: Duration = Duration::from_millis(400);
/// The fast tier runs Rust, Vitest and Playwright side by side, so one slow round can be load from
/// another suite. The best of a few rounds measures the resolver itself.
const ROUNDS: usize = 3;

#[test]
fn resolving_500_links_half_missing_is_within_budget() {
    let f = links_fixture();
    let mut best = Duration::MAX;
    for _ in 0..ROUNDS {
        let started = Instant::now();
        let statuses = f.core.link_resolve(&f.ws, None, None).unwrap();
        best = best.min(started.elapsed());
        assert_eq!(statuses.iter().filter(|s| s.status == Status::Missing).count(), LINKS / 2);
    }
    println!("resolve x{LINKS}: {} ms (best of {ROUNDS})", best.as_millis());
    assert!(best <= BUDGET, "resolving took {best:?}, over {BUDGET:?}");
}
