//! Tauri commands: thin wrappers over `Core`. Every command returns `Result<T, AppError>`.
use serde_json::Value;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_opener::OpenerExt;

use crate::agents::history::ChatMessage;
use crate::agents::prompt::ChatContext;
use crate::agents::AgentStatus;
use crate::board::history::BackupInfo;
use crate::board::BoardFile;
use std::sync::Arc;

use crate::core::{ClipRecord, Core, OpenAction, OpenTarget, RunStarted, SaveResult, VideoRequest, VideoStarted};
use crate::error::{AppError, AppResult};
use crate::links::cleanup::CleanupScan;
use crate::links::model::{AssetRef, FileStatus, LinkKind, LinkRecord, LinkRef};
use crate::search::SearchHit;
use crate::settings::{Settings, SettingsView};
use crate::workspace::manifest::{TabMeta, WorkspaceManifest};
use crate::workspace::{WorkspacePatch, WorkspaceSummary};

#[tauri::command(async)]
pub fn settings_get(core: State<'_, Arc<Core>>) -> SettingsView {
    core.settings_get()
}

#[tauri::command(async)]
pub fn settings_set(app: AppHandle, core: State<'_, Arc<Core>>, settings: Settings) -> AppResult<SettingsView> {
    let view = core.settings_set(settings)?;
    crate::allow_asset_root(&app, &core.root());
    crate::menu::refresh(&app);
    Ok(view)
}

#[tauri::command(async)]
pub fn workspace_list(core: State<'_, Arc<Core>>) -> AppResult<Vec<WorkspaceSummary>> {
    core.workspace_list()
}

#[tauri::command(async)]
pub fn workspace_create(app: AppHandle, core: State<'_, Arc<Core>>, name: String) -> AppResult<WorkspaceSummary> {
    let created = core.workspace_create(&name)?;
    crate::menu::refresh(&app);
    Ok(created)
}

#[tauri::command(async)]
pub fn workspace_open(app: AppHandle, core: State<'_, Arc<Core>>, id: String) -> AppResult<WorkspaceManifest> {
    let manifest = core.workspace_open(&id)?;
    crate::menu::refresh(&app);
    Ok(manifest)
}

#[tauri::command(async)]
pub fn workspace_snapshot(core: State<'_, Arc<Core>>, id: String) -> AppResult<WorkspaceManifest> {
    core.workspace_snapshot(&id)
}

#[tauri::command(async)]
pub fn workspace_update(
    app: AppHandle,
    core: State<'_, Arc<Core>>,
    id: String,
    patch: WorkspacePatch,
) -> AppResult<WorkspaceManifest> {
    let manifest = core.workspace_update(&id, &patch)?;
    if patch.name.is_some() {
        crate::menu::refresh(&app);
    }
    Ok(manifest)
}

#[tauri::command(async)]
pub fn tab_create(core: State<'_, Arc<Core>>, workspace_id: String, title: Option<String>) -> AppResult<TabMeta> {
    core.tab_create(&workspace_id, title.as_deref())
}

#[tauri::command(async)]
pub fn tab_rename(
    core: State<'_, Arc<Core>>,
    workspace_id: String,
    tab_id: String,
    title: String,
) -> AppResult<TabMeta> {
    core.tab_rename(&workspace_id, &tab_id, &title)
}

#[tauri::command(async)]
pub fn tab_duplicate(core: State<'_, Arc<Core>>, workspace_id: String, tab_id: String) -> AppResult<TabMeta> {
    core.tab_duplicate(&workspace_id, &tab_id)
}

#[tauri::command(async)]
pub fn tab_delete(core: State<'_, Arc<Core>>, workspace_id: String, tab_id: String) -> AppResult<WorkspaceManifest> {
    core.tab_delete(&workspace_id, &tab_id)
}

#[tauri::command(async)]
pub fn board_load(core: State<'_, Arc<Core>>, workspace_id: String, tab_id: String) -> AppResult<BoardFile> {
    core.board_load(&workspace_id, &tab_id)
}

#[tauri::command(async)]
pub fn board_save(
    core: State<'_, Arc<Core>>,
    workspace_id: String,
    tab_id: String,
    snapshot: Value,
    rev: u64,
) -> AppResult<SaveResult> {
    core.board_save(&workspace_id, &tab_id, snapshot, rev)
}

#[tauri::command(async)]
pub fn mcp_reply(core: State<'_, Arc<Core>>, id: String, value: Value) -> AppResult<()> {
    core.mcp_reply(&id, value)
}

#[tauri::command(async)]
pub fn board_backups(core: State<'_, Arc<Core>>, workspace_id: String, tab_id: String) -> AppResult<Vec<BackupInfo>> {
    core.board_backups(&workspace_id, &tab_id)
}

#[tauri::command(async)]
pub fn board_restore(
    core: State<'_, Arc<Core>>,
    workspace_id: String,
    tab_id: String,
    backup_id: String,
) -> AppResult<BoardFile> {
    core.board_restore(&workspace_id, &tab_id, &backup_id)
}

#[tauri::command(async)]
pub fn reveal_in_finder(
    app: AppHandle,
    core: State<'_, Arc<Core>>,
    workspace_id: String,
    tab_id: Option<String>,
) -> AppResult<()> {
    let target = core.reveal_target(&workspace_id, tab_id.as_deref())?;
    app.opener()
        .reveal_item_in_dir(&target)
        .map_err(|e| AppError::new("reveal", "Could not show the file in Finder").with_detail(e.to_string()))
}

/// Raw body: the file bytes. Header `x-path`: the URI-encoded destination from the save dialog.
#[tauri::command(async)]
pub fn export_write(core: State<'_, Arc<Core>>, request: Request<'_>) -> AppResult<()> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(AppError::invalid("Export data is missing"));
    };
    let encoded = request.headers().get("x-path").and_then(|v| v.to_str().ok()).unwrap_or_default();
    let path = percent_decode(encoded).ok_or_else(|| AppError::invalid("Export path is malformed"))?;
    core.export_write(std::path::Path::new(&path), bytes)
}

#[tauri::command(async)]
pub fn link_add(
    core: State<'_, Arc<Core>>,
    workspace_id: String,
    source_path: Option<String>,
    record: Option<LinkRecord>,
    replaces: Option<LinkKind>,
) -> AppResult<LinkRef> {
    match (source_path.as_deref(), replaces) {
        (Some(path), Some(kind)) => core.link_add_replacement(&workspace_id, std::path::Path::new(path), kind),
        _ => core.link_add(&workspace_id, source_path.as_deref().map(std::path::Path::new), record.as_ref()),
    }
}

#[tauri::command(async)]
pub fn link_resolve(
    core: State<'_, Arc<Core>>,
    workspace_id: String,
    link_ids: Option<Vec<String>>,
    asset_paths: Option<Vec<String>>,
) -> AppResult<Vec<FileStatus>> {
    core.link_resolve(&workspace_id, link_ids.as_deref(), asset_paths.as_deref())
}

/// What "Clean up unused files…" would remove (07 §8).
#[tauri::command(async)]
pub fn assets_cleanup_scan(core: State<'_, Arc<Core>>, workspace_id: String) -> AppResult<CleanupScan> {
    core.assets_cleanup_scan(&workspace_id)
}

/// Removes what the user confirmed, or returns `conflict` when it changed since.
#[tauri::command(async)]
pub fn assets_cleanup_apply(
    core: State<'_, Arc<Core>>,
    workspace_id: String,
    expected: CleanupScan,
) -> AppResult<CleanupScan> {
    core.assets_cleanup_apply(&workspace_id, &expected)
}

#[tauri::command(async)]
pub fn link_relocate(
    core: State<'_, Arc<Core>>,
    workspace_id: String,
    link_id: String,
    new_path: String,
) -> AppResult<FileStatus> {
    core.link_relocate(&workspace_id, &link_id, std::path::Path::new(&new_path))
}

#[tauri::command(async)]
pub fn link_records(
    core: State<'_, Arc<Core>>,
    workspace_id: String,
    link_ids: Vec<String>,
) -> AppResult<Vec<ClipRecord>> {
    core.link_records(&workspace_id, &link_ids)
}

/// The `.docx` bytes of a linked Word document, as a raw response.
#[tauri::command(async)]
pub fn link_source(core: State<'_, Arc<Core>>, workspace_id: String, link_id: String) -> AppResult<Response> {
    core.link_source(&workspace_id, &link_id).map(Response::new)
}

/// Raw body: the image bytes. Headers `x-workspace` and `x-name` (URI-encoded).
#[tauri::command(async)]
pub fn asset_save(core: State<'_, Arc<Core>>, request: Request<'_>) -> AppResult<AssetRef> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(AppError::invalid("Image data is missing"));
    };
    let header = |name: &str| {
        let encoded = request.headers().get(name).and_then(|v| v.to_str().ok()).unwrap_or_default();
        percent_decode(encoded).ok_or_else(|| AppError::invalid("A request header is malformed"))
    };
    core.asset_save(&header("x-workspace")?, bytes, &header("x-name")?)
}

#[tauri::command(async)]
pub fn asset_copy(
    core: State<'_, Arc<Core>>,
    workspace_id: String,
    from_workspace_id: String,
    path: String,
) -> AppResult<AssetRef> {
    core.asset_copy(&workspace_id, &from_workspace_id, &path)
}

#[tauri::command(async)]
pub fn asset_path(app: AppHandle, core: State<'_, Arc<Core>>, workspace_id: String, path: String) -> AppResult<String> {
    let path = core.asset_path(&workspace_id, &path)?;
    // The root folder can be anywhere, so the asset protocol is opened file by file, only for
    // generated files inside an inkboard.
    app.asset_protocol_scope()
        .allow_file(&path)
        .map_err(|e| AppError::new("scope", "The file can't be shown").with_detail(e.to_string()))?;
    Ok(path.to_string_lossy().into_owned())
}

/// Opens a file in its default app and answers `opened`, or shows it in Finder and answers `revealed`.
#[tauri::command(async)]
pub fn asset_open(
    app: AppHandle,
    core: State<'_, Arc<Core>>,
    workspace_id: String,
    target: OpenTarget,
) -> AppResult<&'static str> {
    match core.open_target(&workspace_id, &target)? {
        OpenAction::Open(path) => app
            .opener()
            .open_path(path.to_string_lossy(), None::<&str>)
            .map(|()| "opened")
            .map_err(|e| AppError::new("open", "Could not open the file").with_detail(e.to_string())),
        OpenAction::Reveal(path) => app
            .opener()
            .reveal_item_in_dir(&path)
            .map(|()| "revealed")
            .map_err(|e| AppError::new("reveal", "Could not show the file in Finder").with_detail(e.to_string())),
    }
}

/// The paths of files copied in Finder, for a file paste.
#[tauri::command(async)]
pub fn clipboard_files(core: State<'_, Arc<Core>>) -> AppResult<Vec<String>> {
    core.clipboard_files()
}

fn percent_decode(input: &str) -> Option<String> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = std::str::from_utf8(bytes.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// UI errors forwarded to the core log (08 §8).
#[tauri::command(async)]
pub fn log_write(level: String, message: String) {
    let message: String = message.chars().take(4000).collect();
    match level.as_str() {
        "error" => tracing::error!(target: "ui", "{message}"),
        "warn" => tracing::warn!(target: "ui", "{message}"),
        _ => tracing::info!(target: "ui", "{message}"),
    }
}

#[cfg(test)]
mod tests {
    use super::percent_decode;

    #[test]
    fn decodes_paths() {
        assert_eq!(percent_decode("%2FUsers%2Fme%2FF%C3%ADsica.pdf").as_deref(), Some("/Users/me/Física.pdf"));
        assert_eq!(percent_decode("%zz"), None);
    }
}

#[tauri::command(async)]
pub fn agent_send(
    core: State<'_, Arc<Core>>,
    workspace_id: String,
    agent: String,
    text: String,
    context: Option<ChatContext>,
) -> AppResult<RunStarted> {
    core.agent_send(&workspace_id, &agent, &text, &context.unwrap_or_default())
}

#[tauri::command(async)]
pub fn agent_stop(core: State<'_, Arc<Core>>, run_id: String) -> AppResult<()> {
    core.agent_stop(&run_id)
}

#[tauri::command(async)]
pub fn agent_new_chat(core: State<'_, Arc<Core>>, workspace_id: String, agent: String) -> AppResult<()> {
    core.agent_new_chat(&workspace_id, &agent)
}

#[tauri::command(async)]
pub fn agent_history(core: State<'_, Arc<Core>>, workspace_id: String, agent: String) -> AppResult<Vec<ChatMessage>> {
    core.agent_history(&workspace_id, &agent)
}

#[tauri::command(async)]
pub fn agent_check(core: State<'_, Arc<Core>>, agent: String) -> AppResult<AgentStatus> {
    core.agent_check(&agent)
}

/// Opens Terminal on the agent CLI's own login, so the account is connected outside Inkboard.
#[tauri::command(async)]
pub fn agent_login(app: AppHandle, core: State<'_, Arc<Core>>, agent: String) -> AppResult<()> {
    let script = core.agent_login_script(&agent)?;
    app.opener()
        .open_path(script.to_string_lossy(), Some("Terminal"))
        .map_err(|e| AppError::new("open", "Could not open Terminal").with_detail(e.to_string()))
}

#[tauri::command(async)]
pub fn video_import(
    core: State<'_, Arc<Core>>,
    workspace_id: String,
    request: VideoRequest,
) -> AppResult<VideoStarted> {
    core.video_import(&workspace_id, &request)
}

#[tauri::command(async)]
pub fn video_retry(core: State<'_, Arc<Core>>, job_id: String) -> AppResult<VideoStarted> {
    core.video_retry(&job_id)
}

#[tauri::command(async)]
pub fn video_cancel(core: State<'_, Arc<Core>>, job_id: String) -> AppResult<()> {
    core.video_cancel(&job_id)
}

#[tauri::command(async)]
pub fn search(core: State<'_, Arc<Core>>, workspace_id: Option<String>, query: String) -> AppResult<Vec<SearchHit>> {
    core.search(workspace_id.as_deref(), &query)
}
