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
