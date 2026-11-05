//! The most recently opened inkboards (File → Open Recent, 01 §14): ids, newest first, at most 8.
use crate::workspace::WorkspaceSummary;

pub const MAX_RECENT: usize = 8;

/// `id` moved to the front; any older copy is dropped and the list is capped.
pub fn push(list: &[String], id: &str) -> Vec<String> {
    let mut next = vec![id.to_string()];
    next.extend(list.iter().filter(|existing| existing.as_str() != id).cloned());
    next.truncate(MAX_RECENT);
    next
}

/// A list read from settings.json: duplicates and anything past the cap are dropped.
pub fn sanitize(list: Vec<String>) -> Vec<String> {
    let mut seen: Vec<String> = Vec::new();
    for id in list {
        if !seen.contains(&id) {
            seen.push(id);
        }
    }
    seen.truncate(MAX_RECENT);
    seen
}

/// The listed inkboards that still exist, in the order of `list`.
pub fn resolve(list: &[String], existing: Vec<WorkspaceSummary>) -> Vec<WorkspaceSummary> {
    list.iter().filter_map(|id| existing.iter().find(|w| &w.id == id).cloned()).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ids(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    fn summary(id: &str) -> WorkspaceSummary {
        WorkspaceSummary { id: id.into(), name: format!("name {id}"), tab_count: 1 }
    }

    #[test]
    fn newest_first() {
        let list = push(&push(&[], "a"), "b");
        assert_eq!(list, ids(&["b", "a"]));
    }

    #[test]
    fn reopening_moves_to_front_without_duplicates() {
        let list = push(&ids(&["c", "b", "a"]), "a");
        assert_eq!(list, ids(&["a", "c", "b"]));
    }

    #[test]
    fn capped_at_eight() {
        let mut list = Vec::new();
        for n in 0..12 {
            list = push(&list, &format!("w{n}"));
        }
        assert_eq!(list.len(), MAX_RECENT);
        assert_eq!(list[0], "w11");
        assert_eq!(list[7], "w4");
    }

    #[test]
    fn sanitize_dedupes_and_caps() {
        let many: Vec<String> = (0..10).map(|n| format!("w{n}")).chain(["w0".to_string()]).collect();
        let list = sanitize(many);
        assert_eq!(list.len(), MAX_RECENT);
        assert_eq!(list[0], "w0");
    }

    #[test]
    fn missing_inkboards_are_dropped_on_listing() {
        let found = resolve(&ids(&["a", "gone", "b"]), vec![summary("b"), summary("a")]);
        let got: Vec<&str> = found.iter().map(|w| w.id.as_str()).collect();
        assert_eq!(got, ["a", "b"]);
    }
}
