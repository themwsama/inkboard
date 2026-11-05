use super::*;
use serde_json::json;

fn rich(text: &str) -> Value {
    json!({"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":text}]}]})
}

fn write_board(folder: &Path, file: &str, tab_id: &str, shapes: Value) {
    let board = crate::board::BoardFile::with_snapshot(tab_id, 1, json!({"schema":{},"store":shapes}));
    crate::workspace::atomic::write_json(&folder.join(file), &board).unwrap();
}

struct Setup {
    _dirs: (tempfile::TempDir, tempfile::TempDir),
    folder: PathBuf,
    manifest: WorkspaceManifest,
    index: Index,
}

fn setup() -> Setup {
    let root = tempfile::tempdir().unwrap();
    let cache = tempfile::tempdir().unwrap();
    let (folder, manifest) = crate::workspace::create(root.path(), "Physics").unwrap();
    let tab = &manifest.tabs[0];
    write_board(
        &folder,
        &tab.file,
        &tab.id,
        json!({
            "shape:s1": {"typeName":"shape","id":"shape:s1","type":"sheet","x":0,"y":0,"props":{"doc":rich("Entropy always grows in a closed system")}},
            "shape:g1": {"typeName":"shape","id":"shape:g1","type":"geo","x":0,"y":400,"props":{"richText":rich("Heat engine")}}
        }),
    );
    let index = Index::open(&cache.path().join("cache/search.sqlite")).unwrap();
    Setup { _dirs: (root, cache), folder, manifest, index }
}

#[test]
fn finds_items_by_prefix_with_marked_snippets_and_ignores_case_and_accents() {
    let mut s = setup();
    s.index.sync(&s.manifest.id, &s.folder, &s.manifest).unwrap();
    let hits = s.index.query(&s.manifest.id, "ENTROP closed").unwrap();
    assert_eq!(hits.len(), 1);
    let hit = &hits[0];
    assert_eq!((hit.kind.as_str(), hit.shape_id.as_deref()), ("shape", Some("shape:s1")));
    assert_eq!(hit.tab_id.as_deref(), Some(s.manifest.tabs[0].id.as_str()));
    assert!(hit.snippet.contains(&format!("{MARK_START}Entropy{MARK_END}")));
    assert_eq!(snippet_markdown(&hit.snippet).matches("**").count(), 4);
    assert_eq!(s.index.query(&s.manifest.id, "héat").unwrap()[0].shape_id.as_deref(), Some("shape:g1"));
    assert!(s.index.query(&s.manifest.id, "nothing-like-this").unwrap().is_empty());
    assert!(s.index.query("another-inkboard", "entropy").unwrap().is_empty());
}

#[test]
fn sync_reads_only_what_changed_and_drops_what_is_gone() {
    let mut s = setup();
    s.index.sync(&s.manifest.id, &s.folder, &s.manifest).unwrap();
    assert!(s.index.has(&s.manifest.id).unwrap());
    let tab = s.manifest.tabs[0].clone();
    write_board(
        &s.folder,
        &tab.file,
        &tab.id,
        json!({"shape:t": {"typeName":"shape","id":"shape:t","type":"text","x":0,"y":0,"props":{"richText":rich("Carnot cycle")}}}),
    );
    s.index.sync(&s.manifest.id, &s.folder, &s.manifest).unwrap();
    assert!(s.index.query(&s.manifest.id, "entropy").unwrap().is_empty());
    assert_eq!(s.index.query(&s.manifest.id, "carnot").unwrap().len(), 1);
    // A renamed tab is found by its new title.
    let renamed = crate::workspace::tabs::rename(&s.folder, &s.manifest, &tab.id, "Thermodynamics").unwrap().0;
    s.index.sync(&s.manifest.id, &s.folder, &renamed).unwrap();
    let by_title = s.index.query(&s.manifest.id, "thermo").unwrap();
    assert_eq!(by_title[0].kind, "tab");
    // A removed tab leaves the index.
    let mut without = renamed.clone();
    without.tabs.clear();
    s.index.sync(&s.manifest.id, &s.folder, &without).unwrap();
    assert!(s.index.query(&s.manifest.id, "carnot").unwrap().is_empty());
}

#[test]
fn a_manifest_write_that_changes_no_title_reindexes_nothing() {
    let mut s = setup();
    s.index.sync(&s.manifest.id, &s.folder, &s.manifest).unwrap();
    let newest =
        |s: &Setup| -> i64 { s.index.conn.query_row("SELECT max(rowid) FROM entries", [], |r| r.get(0)).unwrap() };
    let before = newest(&s);
    // What a tab switch does: the manifest is rewritten with another last_tab_id.
    let mut switched = s.manifest.clone();
    switched.last_tab_id = Some("t_other".into());
    crate::workspace::manifest::write(&s.folder, &switched).unwrap();
    s.index.sync(&s.manifest.id, &s.folder, &switched).unwrap();
    assert_eq!(newest(&s), before, "no row was written again");
    // A title change still is.
    let tab = s.manifest.tabs[0].clone();
    let renamed = crate::workspace::tabs::rename(&s.folder, &switched, &tab.id, "Heat").unwrap().0;
    s.index.sync(&s.manifest.id, &s.folder, &renamed).unwrap();
    let by_title = s.index.query(&s.manifest.id, "heat").unwrap();
    assert!(by_title.iter().any(|hit| hit.kind == "tab" && hit.title == "Heat"));
}

#[test]
fn changed_linked_text_is_indexed_again() {
    let mut s = setup();
    let tab = s.manifest.tabs[0].clone();
    std::fs::create_dir_all(s.folder.join("assets/text")).unwrap();
    std::fs::write(s.folder.join("assets/text/l_3f2a.txt"), "Carnot efficiency").unwrap();
    std::fs::write(
        s.folder.join("links.json"),
        json!({"version":1,"links":{"l_3f2a":{"name":"slides.pdf","kind":"pdf","path":"/x/slides.pdf","status":"ok",
            "derived":{"text":"assets/text/l_3f2a.txt"}}}})
        .to_string(),
    )
    .unwrap();
    write_board(
        &s.folder,
        &tab.file,
        &tab.id,
        json!({"shape:c": {"typeName":"shape","id":"shape:c","type":"document","x":0,"y":0,
            "props":{"name":"slides.pdf","ref":{"type":"link","linkId":"l_3f2a"}}}}),
    );
    s.index.sync(&s.manifest.id, &s.folder, &s.manifest).unwrap();
    assert_eq!(s.index.query(&s.manifest.id, "carnot").unwrap().len(), 1);
    crate::workspace::atomic::write_atomic(&s.folder.join("assets/text/l_3f2a.txt"), b"Boltzmann entropy").unwrap();
    s.index.sync(&s.manifest.id, &s.folder, &s.manifest).unwrap();
    assert!(s.index.query(&s.manifest.id, "carnot").unwrap().is_empty());
    assert_eq!(s.index.query(&s.manifest.id, "boltzmann").unwrap().len(), 1);
}

#[test]
fn videos_are_found_on_their_notes_tab() {
    let mut s = setup();
    let dir = s.folder.join("videos/dQw4w9WgXcQ");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(
        dir.join("context.md"),
        "# Entropy explained\n## Transcript\n[00:00:07] Boltzmann counted microstates.\n",
    )
    .unwrap();
    let meta = json!({"version":1,"id":"dQw4w9WgXcQ","url":"u","title":"Entropy explained","channel":"","durationSec":60.0,
        "chapters":[],"transcriptSource":"captions","language":"en","frames":0,"importedAt":"t","notesTabId":s.manifest.tabs[0].id});
    std::fs::write(dir.join("meta.json"), meta.to_string()).unwrap();
    std::fs::create_dir_all(s.folder.join("videos/not-a-video-id")).unwrap();
    s.index.sync(&s.manifest.id, &s.folder, &s.manifest).unwrap();
    let hits = s.index.query(&s.manifest.id, "microstates").unwrap();
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].kind, "video");
    assert_eq!(hits[0].path, "videos/dQw4w9WgXcQ/context.md");
    assert_eq!(hits[0].tab_id.as_deref(), Some(s.manifest.tabs[0].id.as_str()));
    assert_eq!(hits[0].title, "Entropy explained");
}

#[test]
fn queries_are_words_only_and_bounded() {
    assert_eq!(fts_query("heat \"engine\" OR NEAR(x)").unwrap(), "\"heat\"* \"engine\"* \"OR\"* \"NEAR\"* \"x\"*");
    assert_eq!(fts_query("l'été -x-").unwrap(), "\"l'été\"* \"x\"*");
    assert!(fts_query("  ** ").is_err());
    assert!(fts_query(&"a".repeat(201)).is_err());
}

#[test]
fn a_damaged_index_file_is_rebuilt() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("search.sqlite");
    std::fs::write(&path, b"this is not a database at all, not even close").unwrap();
    let index = Index::open(&path).unwrap();
    assert!(!index.has("w").unwrap());
}
