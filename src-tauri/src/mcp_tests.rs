use super::*;
use crate::agents::{AgentDriver, RunRequest};
use crate::core::Core;
use crate::error::AppResult;
use crate::trash::Trasher;
use rmcp::model::CallToolRequestParams;
use rmcp::transport::{streamable_http_client::StreamableHttpClientTransportConfig, StreamableHttpClientTransport};
use rmcp::ServiceExt;
use tokio::sync::mpsc;

struct Sink(mpsc::UnboundedSender<Value>);
impl EventSink for Sink {
    fn emit(&self, event: &str, payload: Value) {
        if event == "mcp-call" {
            let _ = self.0.send(payload);
        }
    }
}
const PNG: &str = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL/nwAAAABJRU5ErkJggg==";

struct NoTrash;
impl Trasher for NoTrash {
    fn trash(&self, _: &[PathBuf]) -> AppResult<()> {
        Ok(())
    }
}

#[test]
fn server_starts_only_with_both_flags() {
    for (chat, mcp, expected) in [(false, true, false), (true, false, false), (true, true, true)] {
        let root = tempfile::tempdir().unwrap();
        let support = tempfile::tempdir().unwrap();
        std::fs::write(
            support.path().join("settings.json"),
            json!({"rootFolder":root.path(),"features":{"chat":chat,"mcpCanvasTools":mcp}}).to_string(),
        )
        .unwrap();
        let (tx, _) = mpsc::unbounded_channel();
        let core = Core::new(support.path(), Box::new(NoTrash), Arc::new(Sink(tx)));
        core.start_mcp().unwrap();
        assert_eq!(support.path().join("run/mcp-claude.json").exists(), expected);
        if !expected {
            assert_eq!(core.mcp_reply("gone", json!({})).unwrap_err().code, "feature_disabled");
        }
    }
}

#[tokio::test]
async fn real_client_auth_relay_save_and_feature_tool_list() {
    let root = tempfile::tempdir().unwrap();
    let support = tempfile::tempdir().unwrap();
    let (folder, manifest) = crate::workspace::create(root.path(), "Physics").unwrap();
    let tab = manifest.tabs[0].clone();
    let (tx, mut rx) = mpsc::unbounded_channel();
    let state = Arc::new(McpState::new(Arc::new(Sink(tx))));
    state.set_workspace(Some((manifest.id.clone(), folder.clone())));
    let endpoint = start(state.clone(), support.path()).unwrap();
    let run = RunRequest {
        workspace: folder.clone(),
        prompt: "draw".into(),
        session: None,
        allow_shell: false,
        mcp: Some(endpoint.clone()),
        system_prompt_file: support.path().join("system.md"),
    };
    let claude = crate::agents::claude::ClaudeDriver;
    let claude_args = claude.args(&run);
    assert!(claude_args.iter().any(|arg| arg == endpoint.claude_config.to_str().unwrap()));
    assert!(!claude_args.iter().any(|arg| arg.contains(&endpoint.token)));
    assert!(claude.env(&run).is_empty());
    let codex = crate::agents::codex::CodexDriver;
    let codex_args = codex.args(&run);
    assert!(codex_args.iter().any(|arg| arg.contains(&format!("127.0.0.1:{}/mcp", endpoint.port))));
    assert!(!codex_args.iter().any(|arg| arg.contains(&endpoint.token)));
    assert_eq!(codex.env(&run), vec![("INKBOARD_MCP_TOKEN".into(), endpoint.token.clone())]);
    use std::os::unix::fs::PermissionsExt;
    assert_eq!(std::fs::metadata(&endpoint.claude_config).unwrap().permissions().mode() & 0o777, 0o600);
    assert_eq!(std::fs::metadata(support.path()).unwrap().permissions().mode() & 0o777, 0o700);
    let url = format!("http://127.0.0.1:{}/mcp", endpoint.port);
    let http = reqwest::Client::new();
    assert_eq!(http.post(&url).send().await.unwrap().status(), StatusCode::UNAUTHORIZED);
    assert_eq!(
        http.post(&url)
            .header("Host", "evil.test")
            .header("Authorization", format!("Bearer {}", endpoint.token))
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        http.post(&url)
            .header("Origin", "http://evil.test")
            .header("Authorization", format!("Bearer {}", endpoint.token))
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::FORBIDDEN
    );
    let transport = StreamableHttpClientTransport::from_config(
        StreamableHttpClientTransportConfig::with_uri(url).auth_header(endpoint.token.clone()),
    );
    let client = ().serve(transport).await.unwrap();
    let listed = client.list_tools(None).await.unwrap();
    let names: Vec<_> = listed.tools.iter().map(|t| t.name.as_ref()).collect();
    assert!(names.contains(&"add_diagram") && names.contains(&"place_image"));
    assert!(!names.contains(&"search") && !names.contains(&"import_video") && !names.contains(&"get_video_context"));
    for agent in ["claude", "codex"] {
        let responder = state.clone();
        let board_path = folder.join(&tab.file);
        let id = tab.id.clone();
        let responder_task = tokio::spawn(async move {
            let call = rx.recv().await.expect("MCP call reaches fake UI");
            assert_eq!(call["tool"], "add_diagram");
            let board = crate::board::BoardFile::with_snapshot(
                &id,
                1,
                json!({
                    "schema": {}, "store": {"shape:mindmap": {"id":"shape:mindmap","typeName":"shape","type":"geo","x":0,"y":0,"props":{"w":120,"h":44}}}
                }),
            );
            crate::workspace::atomic::write_json(&board_path, &board).unwrap();
            responder
                .reply(
                    call["id"].as_str().unwrap(),
                    json!({"ids":{"root":"shape:mindmap"},"edges":[],"previewData":PNG}),
                )
                .unwrap();
            rx
        });
        let args = json!({"tab":tab.id,"layout":"mindmap","nodes":[{"id":"root","label":"Notes"}],"edges":[]});
        let result = client
            .call_tool(CallToolRequestParams::new("add_diagram").with_arguments(args.as_object().unwrap().clone()))
            .await
            .unwrap();
        rx = responder_task.await.unwrap();
        assert_eq!(result.is_error, Some(false), "{agent}");
        let preview = result.structured_content.as_ref().unwrap()["preview"].as_str().unwrap();
        assert!(folder.join(preview).is_file(), "{agent}");
        assert!(crate::board::load::parse(&std::fs::read(folder.join(&tab.file)).unwrap()).is_ok());
    }
    let missing = client
        .call_tool(
            CallToolRequestParams::new("read_tab")
                .with_arguments(json!({"tab":"outside"}).as_object().unwrap().clone()),
        )
        .await
        .unwrap();
    assert_eq!(missing.is_error, Some(true));
}

#[tokio::test]
async fn tab_scope_missing_files_and_generated_image_confinement() {
    let root = tempfile::tempdir().unwrap();
    let (folder, manifest) = crate::workspace::create(root.path(), "Notes").unwrap();
    let tab = &manifest.tabs[0];
    let board = crate::board::BoardFile::with_snapshot(
        &tab.id,
        1,
        json!({
            "schema": {},
            "store": {
                "shape:missing": {"id":"shape:missing","typeName":"shape","type":"image","x":10,"y":20,"props":{"assetId":"asset:missing","w":120,"h":60}},
                "asset:missing": {"id":"asset:missing","typeName":"asset","type":"image","props":{"name":"gone.png","src":"asset://assets/gone.png"}}
            }
        }),
    );
    crate::workspace::atomic::write_json(&folder.join(&tab.file), &board).unwrap();
    let (tx, _) = mpsc::unbounded_channel();
    let state = Arc::new(McpState::new(Arc::new(Sink(tx))));
    state.set_workspace(Some((manifest.id.clone(), folder.clone())));
    let handler = Handler { state };
    let listed = handler.call("list_tabs", json!({})).await.unwrap();
    assert_eq!(listed[0]["missing"], 1);
    let read = handler.call("read_tab", json!({"tab":format!("tabs/{}.md",slug_of(&tab.file))})).await.unwrap();
    assert_eq!(read["items"][0]["file"]["status"], "missing");
    assert!(read["mirror"].as_str().unwrap().contains("MISSING (deleted or moved)"));
    assert!(handler.call("read_tab", json!({"tab":"../other"})).await.is_err());
    assert!(image_path(&folder, "../outside.png").is_err());
    assert_eq!(image_path(&folder, "assets/gone.png").unwrap_err().code, "not_found");
    let elsewhere = root.path().join("outside.png");
    std::fs::write(&elsewhere, base64::engine::general_purpose::STANDARD.decode(PNG).unwrap()).unwrap();
    std::fs::create_dir_all(folder.join("assets")).unwrap();
    std::os::unix::fs::symlink(&elsewhere, folder.join("assets/linked.png")).unwrap();
    assert!(image_path(&folder, "assets/linked.png").is_err());
    let escaped_tab = root.path().join("outside.board.json");
    std::fs::write(&escaped_tab, b"outside").unwrap();
    std::fs::remove_file(folder.join(&tab.file)).unwrap();
    std::os::unix::fs::symlink(&escaped_tab, folder.join(&tab.file)).unwrap();
    assert!(handler.call("read_tab", json!({"tab":tab.id})).await.is_err());
    std::fs::remove_file(folder.join(&tab.file)).unwrap();
    assert_eq!(handler.call("list_tabs", json!({})).await.unwrap()[0]["missing"], 1);
}
