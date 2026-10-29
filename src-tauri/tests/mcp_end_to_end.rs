//! Integration test 2 (09 §2): start the MCP server through the core, connect a real rmcp client the
//! way each agent does (Claude from its 0600 config file, Codex with the token from its child env),
//! call `add_diagram`, and answer through the relay with a fake UI that saves the tab. Then the
//! flag matrix: the server exists only with `chat` and `mcpCanvasTools`, and gated tools follow
//! their feature (09 §4.3).
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use inkboard_lib::agents::{codex::CodexDriver, AgentDriver, RunRequest};
use inkboard_lib::core::Core;
use inkboard_lib::error::AppResult;
use inkboard_lib::events::EventSink;
use inkboard_lib::features::FeatureSet;
use inkboard_lib::trash::Trasher;
use rmcp::model::CallToolRequestParams;
use rmcp::transport::{streamable_http_client::StreamableHttpClientTransportConfig, StreamableHttpClientTransport};
use rmcp::ServiceExt;
use serde_json::{json, Value};
use tokio::sync::mpsc;

/// A 1×1 PNG, as the UI's `editor.toImage` would return base64-encoded.
const PNG: &str = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL/nwAAAABJRU5ErkJggg==";

/// Forwards `mcp-call` events to the fake UI and keeps everything else for assertions.
struct Sink {
    calls: mpsc::UnboundedSender<Value>,
    events: Mutex<Vec<String>>,
}

impl EventSink for Sink {
    fn emit(&self, event: &str, payload: Value) {
        self.events.lock().unwrap().push(event.to_string());
        if event == "mcp-call" {
            let _ = self.calls.send(payload);
        }
    }
}

struct NoTrash;

impl Trasher for NoTrash {
    fn trash(&self, _paths: &[PathBuf]) -> AppResult<()> {
        Ok(())
    }
}

struct Fixture {
    _dirs: (tempfile::TempDir, tempfile::TempDir),
    support: PathBuf,
    core: Arc<Core>,
    calls: mpsc::UnboundedReceiver<Value>,
}

fn fixture(features: &FeatureSet) -> Fixture {
    let root_dir = tempfile::tempdir().unwrap();
    let support_dir = tempfile::tempdir().unwrap();
    let root = root_dir.path().canonicalize().unwrap();
    let support = support_dir.path().to_path_buf();
    let settings = json!({ "rootFolder": root, "features": serde_json::to_value(features).unwrap() });
    std::fs::write(support.join("settings.json"), settings.to_string()).unwrap();
    let (tx, calls) = mpsc::unbounded_channel();
    let sink = Arc::new(Sink { calls: tx, events: Mutex::new(Vec::new()) });
    let core = Arc::new(Core::new(&support, Box::new(NoTrash), sink));
    core.start_mcp().unwrap();
    Fixture { _dirs: (root_dir, support_dir), support, core, calls }
}

/// The URL and bearer token Claude Code reads from its `--mcp-config` file.
fn claude_connection(config: &Path) -> (String, String) {
    let config: Value = serde_json::from_slice(&std::fs::read(config).unwrap()).unwrap();
    let server = &config["mcpServers"]["inkboard"];
    assert_eq!(server["type"], "http");
    let token = server["headers"]["Authorization"].as_str().unwrap().strip_prefix("Bearer ").unwrap();
    (server["url"].as_str().unwrap().to_string(), token.to_string())
}

/// The URL Codex gets in its `-c` settings and the token it reads from its child environment.
fn codex_connection(core: &Core, workspace: &Path) -> (String, String) {
    let endpoint = core.mcp_endpoint().unwrap().clone();
    let run = RunRequest {
        workspace: workspace.to_path_buf(),
        prompt: "Make a mind map of my notes".into(),
        session: None,
        allow_shell: false,
        mcp: Some(endpoint),
        system_prompt_file: workspace.join("system.md"),
    };
    let args = CodexDriver.args(&run);
    let url_arg = args.iter().find(|a| a.starts_with("mcp_servers.inkboard.url=")).unwrap();
    let url = url_arg.split('"').nth(1).unwrap().to_string();
    let env = CodexDriver.env(&run);
    assert!(args.iter().any(|a| a == "mcp_servers.inkboard.bearer_token_env_var=\"INKBOARD_MCP_TOKEN\""));
    let token = env.iter().find(|(k, _)| k == "INKBOARD_MCP_TOKEN").unwrap().1.clone();
    (url, token)
}

async fn client(url: &str, token: &str) -> rmcp::service::RunningService<rmcp::RoleClient, ()> {
    let config = StreamableHttpClientTransportConfig::with_uri(url.to_string()).auth_header(token.to_string());
    ().serve(StreamableHttpClientTransport::from_config(config)).await.unwrap()
}

fn mind_map(tab: &str) -> serde_json::Map<String, Value> {
    json!({
        "tab": tab, "layout": "mindmap", "near": "selection",
        "nodes": [
            {"id": "root", "label": "My notes", "shape": "ellipse"},
            {"id": "a", "label": "Key idea"},
            {"id": "b", "label": "Details"}
        ],
        "edges": [{"from": "root", "to": "a"}, {"from": "root", "to": "b"}]
    })
    .as_object()
    .unwrap()
    .clone()
}

/// What the UI does for one `add_diagram` call: draw, save the tab through the core, reply.
fn fake_ui_answer(core: &Core, call: &Value, rev: u64) {
    assert_eq!(call["tool"], "add_diagram");
    assert_eq!(call["args"]["layout"], "mindmap");
    let (workspace, tab) = (call["workspaceId"].as_str().unwrap(), call["tabId"].as_str().unwrap());
    let mut store = serde_json::Map::new();
    let mut ids = serde_json::Map::new();
    for (i, node) in call["args"]["nodes"].as_array().unwrap().iter().enumerate() {
        let id = format!("shape:r{rev}n{i}");
        store.insert(id.clone(), json!({
            "typeName": "shape", "id": id, "type": "geo", "x": i * 200, "y": 0, "parentId": "page:page",
            "props": { "w": 120, "h": 44, "geo": "rectangle",
                "richText": { "type": "doc", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": node["label"] }] }] } }
        }));
        ids.insert(node["id"].as_str().unwrap().to_string(), json!(id));
    }
    core.board_save(workspace, tab, json!({ "schema": { "schemaVersion": 2 }, "store": store }), rev).unwrap();
    core.mcp_reply(
        call["id"].as_str().unwrap(),
        json!({ "ids": ids, "edges": ["shape:e1", "shape:e2"], "previewData": PNG }),
    )
    .unwrap();
}

#[tokio::test]
async fn both_agents_draw_a_mind_map_through_the_relay_and_it_is_saved() {
    let mut f = fixture(&FeatureSet::all_on());
    let summary = f.core.workspace_create("Physics").unwrap();
    let manifest = f.core.workspace_open(&summary.id).unwrap();
    let tab = manifest.tabs[0].clone();
    let folder = f.core.root().join("Physics");
    let endpoint = f.core.mcp_endpoint().unwrap().clone();
    assert_eq!(endpoint.claude_config, f.support.join("run/mcp-claude.json"));
    assert!(!format!("{endpoint:?}").contains(&endpoint.token), "the token never reaches Debug output");

    let connections =
        [("claude", claude_connection(&endpoint.claude_config)), ("codex", codex_connection(&f.core, &folder))];
    for (rev, (agent, (url, token))) in (1u64..).zip(connections) {
        let client = client(&url, &token).await;
        let core = f.core.clone();
        let mut calls = std::mem::replace(&mut f.calls, mpsc::unbounded_channel().1);
        let ui = tokio::spawn(async move {
            let call = calls.recv().await.expect("the call reaches the UI");
            tokio::task::spawn_blocking(move || {
                fake_ui_answer(&core, &call, rev);
                calls
            })
            .await
            .unwrap()
        });
        let reply = client
            .call_tool(CallToolRequestParams::new("add_diagram").with_arguments(mind_map(&tab.title)))
            .await
            .unwrap();
        f.calls = ui.await.unwrap();
        assert_eq!(reply.is_error, Some(false), "{agent}");
        let result = reply.structured_content.unwrap();
        assert_eq!(result["ids"].as_object().unwrap().len(), 3, "{agent}");
        let preview = result["preview"].as_str().unwrap();
        assert!(preview.starts_with(".inkboard/previews/") && preview.ends_with(".png"), "{agent}");
        assert!(std::fs::read(folder.join(preview)).unwrap().starts_with(b"\x89PNG"), "{agent}");
        assert!(result.get("previewData").is_none(), "{agent}: the base64 stays out of the reply");

        let saved = f.core.board_load(&manifest.id, &tab.id).unwrap();
        assert_eq!(saved.rev, rev, "{agent}");
        let mirror = std::fs::read_to_string(
            folder
                .join("tabs")
                .join(format!("{}.md", tab.file.trim_start_matches("tabs/").trim_end_matches(".board.json"))),
        )
        .unwrap();
        assert!(mirror.contains("Key idea"), "{agent}: the mirror follows the saved diagram");
        let listed = client.call_tool(CallToolRequestParams::new("list_tabs")).await.unwrap();
        assert_eq!(listed.structured_content.unwrap()[0]["items"], 3, "{agent}");
        client.cancel().await.unwrap();
    }
}

#[tokio::test]
async fn a_waiting_call_ends_with_a_readable_error_when_the_inkboard_changes() {
    let f = fixture(&FeatureSet::all_on());
    let summary = f.core.workspace_create("Quiet").unwrap();
    let manifest = f.core.workspace_open(&summary.id).unwrap();
    let endpoint = f.core.mcp_endpoint().unwrap();
    let (url, token) = claude_connection(&endpoint.claude_config);
    let client = client(&url, &token).await;
    // Switching inkboards cancels a waiting call at once instead of waiting out the 30 s relay.
    let other = f.core.workspace_create("Other").unwrap();
    let core = f.core.clone();
    let switch = tokio::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        core.workspace_open(&other.id).unwrap();
    });
    let args = json!({"tab": manifest.tabs[0].id, "kind": "ellipse"}).as_object().unwrap().clone();
    let reply = client.call_tool(CallToolRequestParams::new("add_shape").with_arguments(args)).await.unwrap();
    switch.await.unwrap();
    assert_eq!(reply.is_error, Some(true));
    assert!(format!("{:?}", reply.content).contains("The open inkboard changed"));
    client.cancel().await.unwrap();
}

#[tokio::test]
async fn the_server_and_its_tools_follow_the_flags_in_every_state() {
    for (name, features) in FeatureSet::test_states() {
        let f = fixture(&features);
        let config = f.support.join("run/mcp-claude.json");
        let expected = features.chat && features.mcp_canvas_tools;
        assert_eq!(f.core.mcp_endpoint().is_some(), expected, "{name}");
        assert_eq!(config.exists(), expected, "{name}");
        if !expected {
            assert_eq!(f.core.mcp_reply("any", json!({})).unwrap_err().code, "feature_disabled", "{name}");
            continue;
        }
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(&config).unwrap().permissions().mode() & 0o777, 0o600, "{name}");
        let (url, token) = claude_connection(&config);
        let client = client(&url, &token).await;
        let tools = client.list_tools(None).await.unwrap().tools;
        let names: Vec<&str> = tools.iter().map(|t| t.name.as_ref()).collect();
        assert_eq!(names.contains(&"search"), features.search, "{name}");
        assert_eq!(names.contains(&"import_video"), features.youtube_import, "{name}");
        assert_eq!(names.contains(&"get_video_context"), features.youtube_import, "{name}");
        for always in ["list_tabs", "read_tab", "add_diagram", "add_drawing", "update_shape", "place_image"] {
            assert!(names.contains(&always), "{name}: {always}");
        }
        let info = client.peer_info().unwrap();
        assert_eq!(info.server_info.as_ref().unwrap().name, "inkboard");
        assert!(info.instructions.as_deref().unwrap().contains("Prefer add_diagram"));
        client.cancel().await.unwrap();
    }
}
