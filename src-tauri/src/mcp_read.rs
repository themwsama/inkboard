use super::*;

pub(super) fn resolve_tab<'a>(manifest: &'a WorkspaceManifest, reference: &str) -> AppResult<&'a TabMeta> {
    manifest
        .tabs
        .iter()
        .find(|tab| {
            tab.id == reference || tab.title == reference || format!("tabs/{}.md", slug_of(&tab.file)) == reference
        })
        .ok_or_else(|| AppError::not_found("That tab is not in the current inkboard"))
}

pub(super) fn list_tabs(state: &McpState) -> AppResult<Value> {
    let (_, folder, manifest) = state.workspace()?;
    let links = store::load(&folder);
    let result: Vec<Value> = manifest
        .tabs
        .iter()
        .map(|tab| {
            let mut entry = json!({"id":tab.id,"title":tab.title,"mirror":format!("tabs/{}.md",slug_of(&tab.file))});
            let (items, missing) = match read_board(&folder, tab) {
                Ok(board) => count_items(&folder, &board, &links),
                Err(error) if error.code == "not_found" => (0, 1),
                // One unreadable tab does not fail the listing; the agent sees which one and why.
                Err(error) => {
                    entry["error"] = json!(error.message);
                    (0, 0)
                }
            };
            entry["items"] = json!(items);
            entry["missing"] = json!(missing);
            entry
        })
        .collect();
    Ok(json!(result))
}

/// A tab's shape count and how many of them point at a missing file, read from the parsed store
/// without rendering the Markdown mirror.
fn count_items(folder: &Path, board: &crate::board::BoardFile, links: &LinksFile) -> (usize, usize) {
    let shapes: Vec<&Value> = board.tldraw["store"]
        .as_object()
        .into_iter()
        .flat_map(|s| s.values())
        .filter(|r| r["typeName"] == "shape")
        .collect();
    let missing = shapes.iter().filter(|shape| shape_file(folder, board, links, shape)["status"] == "missing").count();
    (shapes.len(), missing)
}

/// The `file` field of a shape that shows a file (generated or linked), with its current status;
/// null for any other shape.
fn shape_file(folder: &Path, board: &crate::board::BoardFile, links: &LinksFile, shape: &Value) -> Value {
    let props = &shape["props"];
    let reference = if shape["type"] == "image" {
        let asset_id = props["assetId"].as_str().unwrap_or("");
        let asset = &board.tldraw["store"][asset_id];
        asset["props"]["src"].as_str().and_then(|s| s.strip_prefix("asset://")).map(|s| {
            if let Some(id) = s.strip_prefix("link/") {
                ("linked", id)
            } else {
                ("generated", s)
            }
        })
    } else {
        props["ref"]["type"].as_str().and_then(|source| {
            if source == "link" {
                props["ref"]["linkId"].as_str().map(|id| ("linked", id))
            } else {
                props["ref"]["path"].as_str().map(|path| ("generated", path))
            }
        })
    };
    let Some((source, path)) = reference else { return Value::Null };
    let status = if source == "generated" {
        if crate::assets::resolve_path(folder, path).is_ok_and(|p| p.is_file()) {
            "ok"
        } else {
            "missing"
        }
    } else {
        match links.links.get(path).map(|l| &l.status) {
            Some(Status::Ok) => "ok",
            Some(Status::Offline) => "offline",
            _ => "missing",
        }
    };
    let reported_path =
        if source == "linked" { links.links.get(path).map(|e| e.path.as_str()).unwrap_or(path) } else { path };
    json!({"source":source,"path":reported_path,"status":status})
}

pub(super) fn read_board(folder: &Path, tab: &TabMeta) -> AppResult<crate::board::BoardFile> {
    let path = crate::paths::safe_join(folder, &tab.file)?;
    let bytes = std::fs::read(path).map_err(|_| AppError::not_found("Tab file not found (deleted or moved)"))?;
    load::parse(&bytes)
}

pub(super) fn mirror_text(folder: &Path, tab: &TabMeta, board: &crate::board::BoardFile) -> String {
    let links = store::load(folder);
    mirror::render(&tab.id, &tab.title, board.rev, &board.tldraw, &FileContext { folder, links: &links })
}

pub(super) fn read_tab(folder: &Path, tab: &TabMeta) -> AppResult<Value> {
    let board = read_board(folder, tab)?;
    let store = board.tldraw["store"].as_object();
    let links = store::load(folder);
    let items: Vec<Value> = store
        .into_iter()
        .flat_map(|s| s.values())
        .filter(|r| r["typeName"] == "shape")
        .map(|shape| {
            let props = &shape["props"];
            let label = match shape["type"].as_str().unwrap_or("") {
                "sheet" => mirror::richtext_md::plain_text(&props["doc"]),
                "filecard" | "document" => props["name"].as_str().unwrap_or("").to_string(),
                _ => mirror::richtext_md::plain_text(&props["richText"]),
            };
            let mut item = json!({"id":shape["id"],"type":shape["type"],"label":label,
                "bounds":{"x":shape["x"],"y":shape["y"],"w":props["w"],"h":props["h"]}});
            let file = shape_file(folder, &board, &links, shape);
            if !file.is_null() {
                item["file"] = file;
            }
            item
        })
        .collect();
    Ok(json!({"mirror":mirror_text(folder, tab, &board),"items":items}))
}

pub(super) fn create_tab(state: &McpState, args: &Value) -> AppResult<Value> {
    let input: CreateTab = parse(args)?;
    // Held from the manifest read to its write, like the core's tab edits.
    let _manifest = state.manifest_lock.lock().map_err(|_| AppError::new("state", "Inkboard state is unavailable"))?;
    let (id, folder, manifest) = state.workspace()?;
    crate::paths::safe_join(&folder, "tabs")?;
    let (_, tab) = tabs::create(&folder, &manifest, Some(&input.title))?;
    state.known.remember_file(&folder.join(manifest::MANIFEST_FILE));
    state.sink.emit("workspace-changed", json!({"workspaceId":id}));
    Ok(json!({"id":tab.id,"title":tab.title}))
}

/// Hits returned by one `search` call, and the largest file read for it.
const SEARCH_HITS: usize = 50;
const SEARCH_FILE_BYTES: u64 = 4 * 1024 * 1024;

/// Files `search` reads, relative to the inkboard: tab mirrors, video transcripts and the text
/// Inkboard extracted from linked documents. Links and other folders are not followed.
fn search_files(folder: &Path) -> Vec<String> {
    let list = |dir: &str, suffix: &str| -> Vec<String> {
        let Ok(path) = crate::paths::safe_join(folder, dir) else { return Vec::new() };
        let mut names: Vec<String> = std::fs::read_dir(path)
            .into_iter()
            .flatten()
            .flatten()
            .filter(|entry| entry.file_type().is_ok_and(|t| t.is_file()))
            .filter_map(|entry| entry.file_name().into_string().ok())
            .filter(|name| name.ends_with(suffix))
            .map(|name| format!("{dir}/{name}"))
            .collect();
        names.sort();
        names
    };
    let mut files = list("tabs", ".md");
    let videos = list_dirs(folder, "videos");
    files.extend(videos.into_iter().map(|video| format!("videos/{video}/context.md")));
    files.extend(list("assets/text", ".txt"));
    files
}

fn list_dirs(folder: &Path, dir: &str) -> Vec<String> {
    let Ok(path) = crate::paths::safe_join(folder, dir) else { return Vec::new() };
    let mut names: Vec<String> = std::fs::read_dir(path)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|entry| entry.file_type().is_ok_and(|t| t.is_dir()))
        .filter_map(|entry| entry.file_name().into_string().ok())
        .collect();
    names.sort();
    names
}

/// Lines holding every word of `query`, across mirrors, transcripts and document text (05 §5.1).
pub(super) fn search(folder: &Path, query: &str) -> AppResult<Value> {
    let words: Vec<String> = query.split_whitespace().map(str::to_lowercase).collect();
    if words.is_empty() || query.chars().count() > 200 {
        return Err(AppError::invalid("Search for 1 to 200 characters"));
    }
    let mut hits = Vec::new();
    'files: for rel in search_files(folder) {
        let Ok(path) = crate::paths::safe_join(folder, &rel) else { continue };
        let Ok(meta) = std::fs::symlink_metadata(&path) else { continue };
        if !meta.is_file() || meta.len() > SEARCH_FILE_BYTES {
            continue;
        }
        let Ok(text) = std::fs::read_to_string(&path) else { continue };
        for (index, line) in text.lines().enumerate() {
            let lower = line.to_lowercase();
            if words.iter().all(|word| lower.contains(word.as_str())) {
                let snippet: String = line.trim().chars().take(300).collect();
                hits.push(json!({"path": rel, "line": index + 1, "text": snippet}));
                if hits.len() == SEARCH_HITS {
                    break 'files;
                }
            }
        }
    }
    Ok(json!({"query": query, "hits": hits}))
}
