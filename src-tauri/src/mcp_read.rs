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
    let mut result = Vec::new();
    for tab in &manifest.tabs {
        let (items, missing) = match read_tab(&folder, tab) {
            Ok(read) => {
                let items = read["items"].as_array().expect("read_tab returns items");
                (items.len(), items.iter().filter(|item| item["file"]["status"] == "missing").count())
            }
            Err(error) if error.code == "not_found" => (0, 1),
            Err(error) => return Err(error),
        };
        result.push(json!({"id":tab.id,"title":tab.title,"mirror":format!("tabs/{}.md",slug_of(&tab.file)),"items":items,"missing":missing}));
    }
    Ok(json!(result))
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
            if let Some((source, path)) = reference {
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
                let reported_path = if source == "linked" {
                    links.links.get(path).map(|e| e.path.as_str()).unwrap_or(path)
                } else {
                    path
                };
                item["file"] = json!({"source":source,"path":reported_path,"status":status});
            }
            item
        })
        .collect();
    Ok(json!({"mirror":mirror_text(folder, tab, &board),"items":items}))
}

pub(super) fn create_tab(state: &McpState, args: &Value) -> AppResult<Value> {
    let input: CreateTab = parse(args)?;
    let (id, folder, manifest) = state.workspace()?;
    crate::paths::safe_join(&folder, "tabs")?;
    let (_, tab) = tabs::create(&folder, &manifest, Some(&input.title))?;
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
