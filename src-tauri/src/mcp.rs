//! Loopback MCP server. The handler owns no workspace path: every call resolves the current one.
use std::collections::HashMap;
use std::net::{Ipv4Addr, SocketAddrV4, TcpListener};
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;

use axum::http::{header, HeaderMap, StatusCode};
use axum::middleware::{self, Next};
use axum::{extract::State, http::Request, response::Response, Router};
use base64::Engine;
use rmcp::model::{
    CallToolRequestParams, CallToolResponse, CallToolResult, ContentBlock, Implementation, ListToolsResult,
    PaginatedRequestParams, ServerCapabilities, ServerConfig, Tool,
};
use rmcp::transport::streamable_http_server::{
    session::local::LocalSessionManager, StreamableHttpServerConfig, StreamableHttpService,
};
use rmcp::{service::RequestContext, ErrorData, RoleServer, ServerHandler};
use schemars::JsonSchema;
use serde::Deserialize;
use serde_json::{json, Map, Value};
use subtle::ConstantTimeEq;
use tokio::sync::oneshot;

use crate::agents::McpEndpoint;
use crate::board::load;
use crate::error::{AppError, AppResult};
use crate::events::EventSink;
use crate::features::FeatureSet;
use crate::links::model::{LinksFile, Status};
use crate::links::store;
use crate::mirror::{self, FileContext};
use crate::watcher::KnownHashes;
use crate::workspace::manifest::{self, slug_of, TabMeta, WorkspaceManifest};
use crate::workspace::tabs;

const GUIDE: &str = include_str!("../resources/templates/diagram-guidance.md");
const REPLY_TIMEOUT: Duration = Duration::from_secs(30);
const PNG_MAX_BYTES: usize = 16 * 1024 * 1024;
/// How many PNG previews an inkboard keeps in `.inkboard/previews/`; the oldest go first.
const KEEP_PREVIEWS: usize = 20;

#[derive(Clone)]
struct Auth {
    token: String,
    host: String,
}

async fn guard(
    State(auth): State<Auth>,
    headers: HeaderMap,
    request: Request<axum::body::Body>,
    next: Next,
) -> Result<Response, StatusCode> {
    if headers.contains_key(header::ORIGIN)
        || headers.get_all(header::HOST).iter().count() != 1
        || headers.get(header::HOST).and_then(|v| v.to_str().ok()) != Some(auth.host.as_str())
    {
        return Err(StatusCode::FORBIDDEN);
    }
    if headers.get_all(header::AUTHORIZATION).iter().count() != 1 {
        return Err(StatusCode::UNAUTHORIZED);
    }
    let candidate = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .unwrap_or("");
    if candidate.as_bytes().ct_eq(auth.token.as_bytes()).unwrap_u8() != 1 {
        return Err(StatusCode::UNAUTHORIZED);
    }
    Ok(next.run(request).await)
}

/// Shared with Core. Closing/switching a workspace invalidates outstanding calls.
pub struct McpState {
    sink: Arc<dyn EventSink>,
    /// The launch's effective features: tools of a feature that is off are not registered (05 §5).
    features: FeatureSet,
    current: Mutex<Option<(String, PathBuf)>>,
    pending: Mutex<HashMap<String, oneshot::Sender<Value>>>,
    /// Starts an import in the open inkboard: `(workspace id, url, write notes)`. Set by the core.
    video_host: std::sync::OnceLock<VideoHost>,
    /// Searches the open inkboard through the core's index: `(workspace id, query)`.
    search_host: std::sync::OnceLock<SearchHost>,
    /// Serializes read-modify-write of `workspace.json` with the core's tab and inkboard edits.
    manifest_lock: Arc<Mutex<()>>,
    /// The core's record of its own writes, so the watcher ignores a manifest written here.
    known: Arc<KnownHashes>,
}

pub type SearchHost = Box<dyn Fn(&str, &str) -> AppResult<Value> + Send + Sync>;

pub type VideoHost = Box<dyn Fn(&str, &str, bool) -> AppResult<Value> + Send + Sync>;

impl McpState {
    pub fn new(sink: Arc<dyn EventSink>, features: FeatureSet) -> Self {
        Self::shared(sink, features, Arc::new(Mutex::new(())), Arc::new(KnownHashes::default()))
    }

    /// A server that shares the core's manifest lock and write record.
    pub fn shared(
        sink: Arc<dyn EventSink>,
        features: FeatureSet,
        manifest_lock: Arc<Mutex<()>>,
        known: Arc<KnownHashes>,
    ) -> Self {
        Self {
            sink,
            features,
            current: Mutex::new(None),
            pending: Mutex::new(HashMap::new()),
            video_host: std::sync::OnceLock::new(),
            search_host: std::sync::OnceLock::new(),
            manifest_lock,
            known,
        }
    }

    pub fn set_search_host(&self, host: SearchHost) {
        let _ = self.search_host.set(host);
    }

    pub fn set_video_host(&self, host: VideoHost) {
        let _ = self.video_host.set(host);
    }

    pub fn set_workspace(&self, workspace: Option<(String, PathBuf)>) {
        if let Ok(mut current) = self.current.lock() {
            *current = workspace;
        }
        if let Ok(mut pending) = self.pending.lock() {
            for (_, sender) in pending.drain() {
                let _ = sender.send(json!({"error":"The open inkboard changed"}));
            }
        }
    }

    fn workspace(&self) -> AppResult<(String, PathBuf, WorkspaceManifest)> {
        let (id, folder) = self
            .current
            .lock()
            .map_err(|_| AppError::new("state", "Inkboard state is unavailable"))?
            .clone()
            .ok_or_else(|| AppError::not_found("Open an inkboard first"))?;
        let manifest = manifest::read(&folder)?;
        if manifest.id != id {
            return Err(AppError::not_found("The open inkboard changed"));
        }
        Ok((id, folder, manifest))
    }

    pub fn reply(&self, id: &str, value: Value) -> AppResult<()> {
        let sender = self
            .pending
            .lock()
            .map_err(|_| AppError::new("state", "MCP reply state is unavailable"))?
            .remove(id)
            .ok_or_else(|| AppError::not_found("That MCP call is no longer waiting"))?;
        sender.send(value).map_err(|_| AppError::not_found("That MCP call timed out"))
    }

    async fn relay(
        &self,
        tool: &str,
        tab: &TabMeta,
        workspace_id: &str,
        args: Value,
        folder: &Path,
    ) -> AppResult<Value> {
        let id = uuid::Uuid::new_v4().simple().to_string();
        let (sender, receiver) = oneshot::channel();
        self.pending.lock().map_err(|_| AppError::new("state", "MCP relay is unavailable"))?.insert(id.clone(), sender);
        let expires_at = chrono::Utc::now().timestamp_millis() + REPLY_TIMEOUT.as_millis() as i64;
        self.sink.emit(
            "mcp-call",
            json!({ "id": id, "tool": tool, "tabId": tab.id, "workspaceId": workspace_id, "args": args, "expiresAt": expires_at }),
        );
        let reply = tokio::time::timeout(REPLY_TIMEOUT, receiver).await;
        self.pending.lock().map_err(|_| AppError::new("state", "MCP relay is unavailable"))?.remove(&id);
        let mut value = match reply {
            Ok(Ok(value)) => value,
            _ => return Err(AppError::new("timeout", "Inkboard UI did not respond")),
        };
        if !value.is_object() {
            return Err(AppError::invalid("Invalid canvas reply"));
        }
        if let Some(error) = value.get("error").and_then(Value::as_str) {
            return Err(AppError::invalid(error));
        }
        if let Some(item) = preview_item(tool) {
            if let Some(encoded) = value.get("previewData").and_then(Value::as_str) {
                let bytes = base64::engine::general_purpose::STANDARD.decode(encoded);
                match bytes {
                    Ok(bytes) if bytes.len() <= PNG_MAX_BYTES && bytes.starts_with(b"\x89PNG\r\n\x1a\n") => {
                        let rel = format!(".inkboard/previews/{id}.png");
                        let saved = crate::paths::safe_join(folder, &rel)
                            .and_then(|path| crate::workspace::atomic::write_atomic(&path, &bytes).map(|_| ()));
                        if saved.is_ok() {
                            prune_previews(&folder.join(".inkboard/previews"), KEEP_PREVIEWS);
                            value["preview"] = json!(rel);
                        } else {
                            value["previewError"] =
                                json!(format!("The {item} was saved, but its PNG preview could not be written"));
                        }
                        value.as_object_mut().map(|map| map.remove("previewData"));
                    }
                    _ => {
                        value["previewError"] = json!(format!("The {item} was saved, but its PNG preview was invalid"));
                        value.as_object_mut().map(|map| map.remove("previewData"));
                    }
                }
            } else if value.get("previewError").and_then(Value::as_str).is_none() {
                value["previewError"] = json!(format!("The {item} was saved, but its PNG preview is unavailable"));
            }
        }
        Ok(value)
    }
}

pub fn start(state: Arc<McpState>, run_dir: &Path) -> AppResult<McpEndpoint> {
    let listener = TcpListener::bind(SocketAddrV4::new(Ipv4Addr::LOCALHOST, 0))
        .map_err(|e| AppError::io("start MCP server", &e))?;
    listener.set_nonblocking(true).map_err(|e| AppError::io("start MCP server", &e))?;
    let port = listener.local_addr().map_err(|e| AppError::io("read MCP port", &e))?.port();
    let token = format!("{}{}", uuid::Uuid::new_v4().simple(), uuid::Uuid::new_v4().simple());
    let config = run_dir.join("mcp-claude.json");
    write_private_config(&config, port, &token)?;
    let auth = Auth { token: token.clone(), host: format!("127.0.0.1:{port}") };
    let service = StreamableHttpService::new(
        move || Ok(Handler { state: state.clone() }),
        LocalSessionManager::default().into(),
        StreamableHttpServerConfig::default().with_legacy_session_mode(false).with_json_response(true),
    );
    let router = Router::new().nest_service("/mcp", service).layer(middleware::from_fn_with_state(auth, guard));
    tauri::async_runtime::spawn(async move {
        match tokio::net::TcpListener::from_std(listener) {
            Ok(listener) => {
                if let Err(error) = axum::serve(listener, router).await {
                    tracing::error!(%error, "MCP server stopped");
                }
            }
            Err(error) => tracing::error!(%error, "MCP listener could not start"),
        }
    });
    Ok(McpEndpoint { port, token, claude_config: config })
}

fn write_private_config(path: &Path, port: u16, token: &str) -> AppResult<()> {
    use std::fs::OpenOptions;
    use std::io::Write;
    use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
    let parent = path.parent().ok_or_else(|| AppError::invalid("MCP config needs a folder"))?;
    std::fs::create_dir_all(parent).map_err(|e| AppError::io("create MCP config folder", &e))?;
    if !std::fs::symlink_metadata(parent)
        .map_err(|e| AppError::io("inspect MCP config folder", &e))?
        .file_type()
        .is_dir()
    {
        return Err(AppError::invalid("MCP config folder must not be a link"));
    }
    std::fs::set_permissions(parent, std::fs::Permissions::from_mode(0o700))
        .map_err(|e| AppError::io("secure MCP config folder", &e))?;
    let bytes = serde_json::to_vec(
        &json!({"mcpServers":{"inkboard":{"type":"http","url":format!("http://127.0.0.1:{port}/mcp"),"headers":{"Authorization":format!("Bearer {token}")}}}}),
    )?;
    let temporary = parent.join(format!(".mcp-{}", uuid::Uuid::new_v4().simple()));
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&temporary)
        .map_err(|e| AppError::io("write MCP config", &e))?;
    if let Err(error) = file.write_all(&bytes).and_then(|_| file.sync_all()) {
        let _ = std::fs::remove_file(&temporary);
        return Err(AppError::io("write MCP config", &error));
    }
    std::fs::rename(&temporary, path).map_err(|error| {
        let _ = std::fs::remove_file(&temporary);
        AppError::io("replace MCP config", &error)
    })?;
    Ok(())
}

#[derive(Clone)]
struct Handler {
    state: Arc<McpState>,
}

fn schema<T: JsonSchema>() -> Arc<Map<String, Value>> {
    let value = serde_json::to_value(schemars::schema_for!(T)).expect("schema");
    Arc::new(value.as_object().expect("object schema").clone())
}

static TOOLS: LazyLock<Vec<Tool>> = LazyLock::new(build_tools);

/// Tools that belong to another feature, and that feature (05 §5 Lifecycle).
const GATED: [(&str, crate::features::Feature); 3] = [
    ("search", crate::features::Feature::Search),
    ("import_video", crate::features::Feature::YoutubeImport),
    ("get_video_context", crate::features::Feature::YoutubeImport),
];

/// The tools registered for a feature set; a gated tool whose feature is off is absent.
pub fn tools_for(features: &FeatureSet) -> Vec<Tool> {
    TOOLS
        .iter()
        .filter(|tool| GATED.iter().all(|(name, feature)| tool.name != *name || features.is_on(*feature)))
        .cloned()
        .collect()
}

/// Deletes all but the `keep` newest `.png` files in `dir`. Best effort: a preview that cannot be
/// removed is logged and left.
fn prune_previews(dir: &Path, keep: usize) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    let mut previews: Vec<(std::time::SystemTime, PathBuf)> = entries
        .filter_map(|e| e.ok())
        .filter(|e| e.path().extension().is_some_and(|ext| ext == "png"))
        .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path())))
        .collect();
    if previews.len() <= keep {
        return;
    }
    previews.sort();
    for (_, path) in &previews[..previews.len() - keep] {
        if let Err(err) = std::fs::remove_file(path) {
            tracing::warn!(error = %err, "could not remove an old preview");
        }
    }
}

/// Tools whose reply carries a PNG preview of what they drew, and the word their errors use.
fn preview_item(tool: &str) -> Option<&'static str> {
    match tool {
        "add_diagram" => Some("diagram"),
        "add_drawing" => Some("drawing"),
        _ => None,
    }
}

fn build_tools() -> Vec<Tool> {
    vec![
        Tool::new(
            "list_tabs",
            "List tabs in the currently open inkboard, including missing file counts.",
            schema::<Empty>(),
        ),
        Tool::new(
            "read_tab",
            "Read a tab's Markdown mirror and canvas items, including missing files.",
            schema::<TabInput>(),
        ),
        Tool::new("create_tab", "Create a tab in the current inkboard without switching views.", schema::<CreateTab>()),
        Tool::new(
            "add_sheet",
            "Write Markdown on a lined sheet, overflowing into a chain when needed.",
            schema::<AddSheet>(),
        ),
        Tool::new(
            "append_to_sheet",
            "Append Markdown to a lined sheet and its overflow chain.",
            schema::<AppendSheet>(),
        ),
        Tool::new(
            "add_text",
            "Add a text box near an item, the selection, viewport, or empty area.",
            schema::<AddText>(),
        ),
        Tool::new("add_shape", "Add an ellipse, rectangle, diamond, or triangle.", schema::<AddShape>()),
        Tool::new("add_arrow", "Add an arrow bound to two existing shapes.", schema::<AddArrow>()),
        Tool::new(
            "add_drawing",
            "Draw freehand with the pen: each stroke is a line through [x, y] points (canvas units from the \
             drawing's top left), smooth unless smooth: false. Closed strokes can be filled. Strokes keep \
             their relative positions and are placed as one undo step. Returns the canvas x, y of point \
             [0, 0]: pass them to later calls so a drawing in several parts stays together. Returns a \
             preview PNG to check.",
            schema::<AddDrawing>(),
        ),
        Tool::new(
            "add_diagram",
            format!("Lay out and draw a whole diagram as one undo step.\n{GUIDE}"),
            schema::<AddDiagram>(),
        ),
        Tool::new(
            "update_shape",
            "Update an item label, color, fill, position, or size, respecting its resize policy.",
            schema::<UpdateShape>(),
        ),
        Tool::new("delete_shape", "Delete one or more shapes as one undo step.", schema::<DeleteShape>()),
        Tool::new(
            "place_image",
            "Place a generated image from within this inkboard; originals are referenced in place.",
            schema::<PlaceImage>(),
        ),
        Tool::new(
            "search",
            "Search this inkboard's tab notes, video transcripts and linked documents' text for words.",
            schema::<SearchInput>(),
        ),
        Tool::new(
            "import_video",
            "Import a YouTube video into this inkboard: transcript, keyframes and videos/<id>/context.md. \
             Returns a jobId; when it finishes, read it with get_video_context. writeNotes also has an agent \
             write a notes tab.",
            schema::<ImportVideo>(),
        ),
        Tool::new(
            "get_video_context",
            "Read an imported video's context.md (transcript, chapters, keyframes) by video id or title.",
            schema::<VideoInput>(),
        ),
    ]
}

impl ServerHandler for Handler {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(Implementation::new("inkboard", env!("CARGO_PKG_VERSION")))
            .with_instructions(GUIDE)
    }
    async fn list_tools(
        &self,
        _: Option<PaginatedRequestParams>,
        _: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, ErrorData> {
        Ok(ListToolsResult::with_all_items(tools_for(&self.state.features)))
    }
    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        _: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, ErrorData> {
        let args = Value::Object(request.arguments.unwrap_or_default());
        let result = self.call(&request.name, args).await;
        let response = match result {
            Ok(value) => {
                let mut result = CallToolResult::success(vec![ContentBlock::text(value.to_string())]);
                result.structured_content = Some(value);
                result
            }
            Err(error) => CallToolResult::error(vec![ContentBlock::text(error.message)]),
        };
        Ok(response.into())
    }
}

impl Handler {
    async fn call(&self, name: &str, args: Value) -> AppResult<Value> {
        if !tools_for(&self.state.features).iter().any(|t| t.name == name) {
            return Err(AppError::not_found("Unknown canvas tool"));
        }
        if name == "search" {
            let input: SearchInput = parse(&args)?;
            let (workspace_id, folder, _) = self.state.workspace()?;
            // The index when the core is attached; a plain scan of the same files otherwise.
            return match self.state.search_host.get() {
                Some(host) => host(&workspace_id, &input.query),
                None => search(&folder, &input.query),
            };
        }
        if name == "import_video" {
            let input: ImportVideo = parse(&args)?;
            let (workspace_id, _, _) = self.state.workspace()?;
            let host =
                self.state.video_host.get().ok_or_else(|| AppError::new("state", "Video import is unavailable"))?;
            return host(&workspace_id, &input.url, input.write_notes.unwrap_or(false));
        }
        if name == "get_video_context" {
            let input: VideoInput = parse(&args)?;
            let (_, folder, _) = self.state.workspace()?;
            return crate::core::Core::video_context(&folder, &input.video);
        }
        if name == "list_tabs" {
            return list_tabs(&self.state);
        }
        if name == "create_tab" {
            return create_tab(&self.state, &args);
        }
        let (workspace_id, folder, manifest) = self.state.workspace()?;
        let tab_name = args.get("tab").and_then(Value::as_str).ok_or_else(|| AppError::invalid("tab is required"))?;
        let tab = resolve_tab(&manifest, tab_name)?.clone();
        crate::paths::safe_join(&folder, &tab.file)?;
        if name == "read_tab" {
            return read_tab(&folder, &tab);
        }
        validate(name, &args, &folder)?;
        self.state.relay(name, &tab, &workspace_id, args, &folder).await
    }
}

#[path = "mcp_input.rs"]
mod input;
#[path = "mcp_read.rs"]
mod read;
use input::*;
use read::*;

#[cfg(test)]
#[path = "mcp_tests.rs"]
mod tests;
