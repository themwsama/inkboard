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
    let state = Arc::new(McpState::new(Arc::new(Sink(tx)), crate::features::FeatureSet::all_on()));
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
    assert!(names.contains(&"add_diagram") && names.contains(&"place_image") && names.contains(&"add_drawing"));
    assert!(names.contains(&"search") && names.contains(&"import_video") && names.contains(&"get_video_context"));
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
    let state = Arc::new(McpState::new(Arc::new(Sink(tx)), crate::features::FeatureSet::all_on()));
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

#[test]
fn gated_tools_follow_their_feature_in_every_flag_state() {
    for (name, features) in crate::features::FeatureSet::test_states() {
        let names: Vec<String> = tools_for(&features).iter().map(|t| t.name.to_string()).collect();
        assert_eq!(names.contains(&"search".to_string()), features.search, "{name}");
        assert_eq!(names.contains(&"import_video".to_string()), features.youtube_import, "{name}");
        assert_eq!(names.contains(&"get_video_context".to_string()), features.youtube_import, "{name}");
        assert!(names.contains(&"add_diagram".to_string()), "{name}");
    }
}

#[tokio::test]
async fn search_finds_words_in_mirrors_transcripts_and_document_text_only() {
    let root = tempfile::tempdir().unwrap();
    let (folder, manifest) = crate::workspace::create(root.path(), "Notes").unwrap();
    std::fs::create_dir_all(folder.join("videos/abc")).unwrap();
    std::fs::create_dir_all(folder.join("assets/text")).unwrap();
    std::fs::write(folder.join("tabs/extra.md"), "# Heat\nEntropy always grows\nnothing here\n").unwrap();
    std::fs::write(folder.join("videos/abc/context.md"), "[01:10] entropy and the arrow of time\n").unwrap();
    std::fs::write(folder.join("assets/text/l_1.txt"), "ENTROPY grows in a closed system\n").unwrap();
    std::fs::write(folder.join("AGENTS.md"), "entropy grows outside the searched folders\n").unwrap();
    std::os::unix::fs::symlink(root.path().join("elsewhere.md"), folder.join("tabs/linked.md")).unwrap();
    std::fs::write(root.path().join("elsewhere.md"), "entropy grows elsewhere").unwrap();
    let (tx, _) = mpsc::unbounded_channel();
    let state = Arc::new(McpState::new(Arc::new(Sink(tx)), crate::features::FeatureSet::all_on()));
    state.set_workspace(Some((manifest.id.clone(), folder.clone())));
    let handler = Handler { state };
    let found = handler.call("search", json!({"query":"entropy GROWS"})).await.unwrap();
    let paths: Vec<&str> = found["hits"].as_array().unwrap().iter().map(|h| h["path"].as_str().unwrap()).collect();
    assert_eq!(paths, ["tabs/extra.md", "assets/text/l_1.txt"]);
    assert_eq!(found["hits"][0]["line"], 2);
    let video = handler.call("search", json!({"query":"arrow of time"})).await.unwrap();
    assert_eq!(video["hits"][0]["path"], "videos/abc/context.md");
    assert!(handler.call("search", json!({"query":"  "})).await.is_err());
    assert!(handler.call("search", json!({"query":"x","limit":3})).await.is_err());

    let (tx, _) = mpsc::unbounded_channel();
    let off = crate::features::FeatureSet { search: false, ..crate::features::FeatureSet::all_on() };
    let state = Arc::new(McpState::new(Arc::new(Sink(tx)), off));
    state.set_workspace(Some((manifest.id.clone(), folder)));
    let gated = Handler { state }.call("search", json!({"query":"entropy"})).await.unwrap_err();
    assert_eq!(gated.message, "Unknown canvas tool");
}

#[tokio::test]
async fn every_tool_rejects_invalid_input_before_reaching_the_canvas() {
    let root = tempfile::tempdir().unwrap();
    let (folder, manifest) = crate::workspace::create(root.path(), "Inputs").unwrap();
    let tab = manifest.tabs[0].id.clone();
    let (tx, mut rx) = mpsc::unbounded_channel();
    let state = Arc::new(McpState::new(Arc::new(Sink(tx)), crate::features::FeatureSet::all_on()));
    state.set_workspace(Some((manifest.id.clone(), folder)));
    let handler = Handler { state };
    let node = |id: &str| json!({"id": id, "label": "Node"});
    let many: Vec<Value> = (0..61).map(|i| node(&format!("n{i}"))).collect();
    let cases = [
        ("add_sheet", json!({"tab": tab})),
        ("append_to_sheet", json!({"tab": tab, "markdown": "x"})),
        ("add_text", json!({"tab": tab, "text": 3})),
        ("add_shape", json!({"tab": tab, "kind": "star"})),
        ("add_shape", json!({"tab": tab, "kind": "ellipse", "colour": "red"})),
        ("add_arrow", json!({"tab": tab, "from": "shape:a"})),
        ("add_drawing", json!({"tab": tab, "strokes": []})),
        ("add_drawing", json!({"tab": tab, "strokes": [{"points": []}]})),
        ("add_drawing", json!({"tab": tab, "strokes": [{"points": [[0, 0], [1]]}]})),
        ("add_drawing", json!({"tab": tab, "strokes": [{"points": [[0, 0], [5000, 0]]}]})),
        ("add_drawing", json!({"tab": tab, "strokes": [{"points": [[0, 0]]}], "size": "huge"})),
        ("add_drawing", json!({"tab": tab, "strokes": [{"points": [[0, 0]], "pressure": 1}]})),
        ("add_drawing", json!({"tab": tab, "strokes": [{"points": [[0, 0]], "fill": "solid"}]})),
        ("add_drawing", json!({"tab": tab, "strokes": [{"points": [[0, 0]], "closed": true, "fill": "dots"}]})),
        ("add_drawing", json!({"tab": tab, "strokes": [{"points": [[0, 0]], "size": "huge"}]})),
        ("add_drawing", json!({"tab": tab, "strokes": [{"points": [[0, 0]]}], "x": 10})),
        ("add_drawing", json!({"tab": tab, "strokes": [{"points": [[0, 0]]}], "x": 1, "y": 2, "near": "viewport"})),
        ("add_drawing", json!({"tab": tab, "strokes": vec![json!({"points": [[0, 0]]}); 301]})),
        ("add_drawing", json!({"tab": tab, "strokes": [{"points": vec![[0, 0]; 1001]}]})),
        ("update_shape", json!({"tab": tab})),
        ("delete_shape", json!({"tab": tab, "ids": "all"})),
        ("place_image", json!({"tab": tab, "path": "/etc/passwd"})),
        ("place_image", json!({"tab": tab, "path": "tabs/../../x.png"})),
        ("add_diagram", json!({"tab": tab, "layout": "spiral", "nodes": [node("a")], "edges": []})),
        ("add_diagram", json!({"tab": tab, "layout": "flow", "nodes": many, "edges": []})),
        ("add_diagram", json!({"tab": tab, "layout": "flow", "nodes": [node("a"), node("a")], "edges": []})),
        (
            "add_diagram",
            json!({"tab": tab, "layout": "flow", "nodes": [{"id":"a","label": "x".repeat(61)}], "edges": []}),
        ),
        ("add_diagram", json!({"tab": tab, "layout": "flow", "nodes": [node("a")], "edges": [{"from":"a","to":"z"}]})),
        ("add_diagram", json!({"tab": tab, "layout": "grid", "nodes": [node("a")], "edges": [{"from":"a","to":"a"}]})),
        ("add_diagram", json!({"tab": tab, "layout": "flow", "direction": "up", "nodes": [node("a")], "edges": []})),
        ("add_shape", json!({"kind": "ellipse"})),
        ("add_shape", json!({"tab": "No such tab", "kind": "ellipse"})),
        ("create_tab", json!({})),
        ("no_such_tool", json!({})),
    ];
    for (tool, args) in cases {
        assert!(handler.call(tool, args.clone()).await.is_err(), "{tool} {args}");
    }
    assert!(rx.try_recv().is_err(), "nothing invalid reaches the UI");
}

#[tokio::test]
async fn video_tools_start_an_import_and_read_its_context() {
    let root = tempfile::tempdir().unwrap();
    let (folder, manifest) = crate::workspace::create(root.path(), "Videos").unwrap();
    let (tx, _) = mpsc::unbounded_channel();
    let state = Arc::new(McpState::new(Arc::new(Sink(tx)), crate::features::FeatureSet::all_on()));
    state.set_workspace(Some((manifest.id.clone(), folder.clone())));
    let handler = Handler { state: state.clone() };
    let args = json!({"url":"https://youtu.be/dQw4w9WgXcQ"});
    assert_eq!(handler.call("import_video", args.clone()).await.unwrap_err().message, "Video import is unavailable");
    let seen = Arc::new(std::sync::Mutex::new(Vec::new()));
    let record = seen.clone();
    state.set_video_host(Box::new(move |workspace: &str, url: &str, notes: bool| {
        record.lock().unwrap().push((workspace.to_string(), url.to_string(), notes));
        Ok(json!({"jobId":"v_1","videoId":"dQw4w9WgXcQ"}))
    }));
    assert_eq!(handler.call("import_video", args).await.unwrap()["jobId"], "v_1");
    handler.call("import_video", json!({"url":"https://youtu.be/dQw4w9WgXcQ","writeNotes":true})).await.unwrap();
    assert_eq!(seen.lock().unwrap()[1], (manifest.id.clone(), "https://youtu.be/dQw4w9WgXcQ".to_string(), true));
    assert!(handler.call("import_video", json!({"link":"x"})).await.is_err());
    let missing = handler.call("get_video_context", json!({"video":"dQw4w9WgXcQ"})).await.unwrap_err();
    assert_eq!(missing.message, "No imported video has that id or title");
    std::fs::create_dir_all(folder.join("videos/dQw4w9WgXcQ")).unwrap();
    std::fs::write(folder.join("videos/dQw4w9WgXcQ/context.md"), "# Entropy\n").unwrap();
    let found = handler.call("get_video_context", json!({"video":"dQw4w9WgXcQ"})).await.unwrap();
    assert_eq!(
        (found["path"].as_str(), found["context"].as_str()),
        (Some("videos/dQw4w9WgXcQ/context.md"), Some("# Entropy\n"))
    );
    std::fs::remove_file(folder.join("videos/dQw4w9WgXcQ/context.md")).unwrap();
    let gone = handler.call("get_video_context", json!({"video":"dQw4w9WgXcQ"})).await.unwrap_err();
    assert_eq!(gone.message, "Video context deleted or moved");
}

#[tokio::test]
async fn list_tabs_reports_a_corrupt_tab_without_failing_the_call() {
    let root = tempfile::tempdir().unwrap();
    let (folder, manifest) = crate::workspace::create(root.path(), "Notes").unwrap();
    let broken = crate::workspace::tabs::create(&folder, &manifest, Some("Broken")).unwrap().1;
    std::fs::write(folder.join(&broken.file), b"{ not a board").unwrap();
    let (tx, _) = mpsc::unbounded_channel();
    let state = Arc::new(McpState::new(Arc::new(Sink(tx)), crate::features::FeatureSet::all_on()));
    state.set_workspace(Some((manifest.id.clone(), folder.clone())));
    let listed = Handler { state }.call("list_tabs", json!({})).await.unwrap();
    assert_eq!(listed.as_array().unwrap().len(), 2);
    assert!(listed[0].get("error").is_none(), "{listed}");
    assert_eq!(listed[0]["items"], 0);
    assert_eq!(listed[1]["id"], broken.id.as_str());
    assert!(listed[1]["error"].as_str().is_some_and(|e| !e.is_empty()), "{listed}");
}

#[test]
fn concurrent_create_tab_calls_keep_every_tab_in_the_manifest() {
    let root = tempfile::tempdir().unwrap();
    let (folder, manifest) = crate::workspace::create(root.path(), "Notes").unwrap();
    let (tx, _) = mpsc::unbounded_channel();
    let state = Arc::new(McpState::new(Arc::new(Sink(tx)), crate::features::FeatureSet::all_on()));
    state.set_workspace(Some((manifest.id.clone(), folder.clone())));
    std::thread::scope(|scope| {
        for t in 0..6 {
            let state = &state;
            scope.spawn(move || {
                for i in 0..5 {
                    create_tab(state, &json!({"title": format!("Tab {t}-{i}")})).unwrap();
                }
            });
        }
    });
    let after = manifest::read(&folder).unwrap();
    assert_eq!(after.tabs.len(), 1 + 30);
    assert_eq!(std::fs::read_dir(folder.join("tabs")).unwrap().count(), after.tabs.len());
}

#[test]
fn only_the_newest_previews_are_kept() {
    let dir = tempfile::tempdir().unwrap();
    let base = std::time::SystemTime::UNIX_EPOCH + Duration::from_secs(1_700_000_000);
    for n in 0..25u64 {
        let file = std::fs::File::create(dir.path().join(format!("{n:02}.png"))).unwrap();
        file.set_modified(base + Duration::from_secs(n)).unwrap();
    }
    std::fs::write(dir.path().join("notes.txt"), b"x").unwrap();
    prune_previews(dir.path(), KEEP_PREVIEWS);
    let mut left: Vec<String> = std::fs::read_dir(dir.path())
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .filter(|name| name.ends_with(".png"))
        .collect();
    left.sort();
    assert_eq!(left.len(), KEEP_PREVIEWS);
    assert_eq!(left[0], "05.png");
    assert!(dir.path().join("notes.txt").exists());
}
