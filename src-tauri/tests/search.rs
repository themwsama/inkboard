//! Search through the core (Phase 6): a save is found without any hook in the save path, MCP
//! `search` answers from the same index, and `search` is gated in every flag state (09 §4.3).
use std::path::PathBuf;
use std::sync::Arc;

use inkboard_lib::core::Core;
use inkboard_lib::error::AppResult;
use inkboard_lib::events::EventSink;
use inkboard_lib::features::FeatureSet;
use inkboard_lib::trash::Trasher;
use rmcp::model::CallToolRequestParams;
use rmcp::transport::{streamable_http_client::StreamableHttpClientTransportConfig, StreamableHttpClientTransport};
use rmcp::ServiceExt;
use serde_json::{json, Value};

struct NullSink;

impl EventSink for NullSink {
    fn emit(&self, _event: &str, _payload: Value) {}
}

struct NoTrash;

impl Trasher for NoTrash {
    fn trash(&self, _paths: &[PathBuf]) -> AppResult<()> {
        Ok(())
    }
}

struct Fixture {
    _dirs: (tempfile::TempDir, tempfile::TempDir),
    core: Arc<Core>,
    workspace: String,
    tab: String,
}

fn fixture(features: FeatureSet) -> Fixture {
    let root_dir = tempfile::tempdir().unwrap();
    let support = tempfile::tempdir().unwrap();
    let root = root_dir.path().canonicalize().unwrap();
    let settings =
        json!({ "rootFolder": root, "ytDlpAutoUpdate": false, "features": serde_json::to_value(features).unwrap() });
    std::fs::write(support.path().join("settings.json"), settings.to_string()).unwrap();
    let core = Arc::new(Core::new(support.path(), Box::new(NoTrash), Arc::new(NullSink)));
    core.set_search_path(support.path().join("caches/search.sqlite"));
    core.attach();
    core.start_mcp().unwrap();
    let workspace = core.workspace_create("Physics").unwrap().id;
    let manifest = core.workspace_open(&workspace).unwrap();
    let tab = manifest.tabs[0].id.clone();
    Fixture { _dirs: (root_dir, support), core, workspace, tab }
}

fn sheet(text: &str) -> Value {
    json!({ "schema": { "schemaVersion": 2 }, "store": { "shape:s1": {
        "typeName": "shape", "id": "shape:s1", "type": "sheet", "x": 0, "y": 0, "parentId": "page:page",
        "props": { "doc": { "type": "doc", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": text }] }] } }
    } } })
}

#[test]
fn a_saved_tab_is_found_and_the_next_save_replaces_it() {
    let f = fixture(FeatureSet::all_on());
    f.core.board_save(&f.workspace, &f.tab, sheet("Entropy always grows"), 1).unwrap();
    let hits = f.core.search(None, "entropy").unwrap();
    assert_eq!(hits.len(), 1);
    assert_eq!((hits[0].tab_id.as_deref(), hits[0].shape_id.as_deref()), (Some(f.tab.as_str()), Some("shape:s1")));
    f.core.board_save(&f.workspace, &f.tab, sheet("Heat flows from hot to cold"), 2).unwrap();
    assert!(f.core.search(Some(&f.workspace), "entropy").unwrap().is_empty());
    assert_eq!(f.core.search(Some(&f.workspace), "flows hot").unwrap().len(), 1);
    assert_eq!(f.core.search(None, "  ").unwrap_err().code, "invalid_input");
}

#[tokio::test]
async fn mcp_search_answers_from_the_index() {
    let f = fixture(FeatureSet::all_on());
    f.core.board_save(&f.workspace, &f.tab, sheet("Carnot cycle efficiency"), 1).unwrap();
    let endpoint = f.core.mcp_endpoint().unwrap();
    let config = StreamableHttpClientTransportConfig::with_uri(format!("http://127.0.0.1:{}/mcp", endpoint.port))
        .auth_header(endpoint.token.clone());
    let client = ().serve(StreamableHttpClientTransport::from_config(config)).await.unwrap();
    let args = json!({ "query": "carnot" }).as_object().unwrap().clone();
    let reply = client.call_tool(CallToolRequestParams::new("search").with_arguments(args)).await.unwrap();
    let result = reply.structured_content.unwrap();
    assert_eq!(result["hits"][0]["tab"], "Tab 1");
    assert_eq!(result["hits"][0]["shape"], "shape:s1");
    assert!(result["hits"][0]["text"].as_str().unwrap().contains("**Carnot**"));
    client.cancel().await.unwrap();
}

#[test]
fn search_is_refused_with_its_flag_off_in_every_state() {
    for (name, features) in FeatureSet::test_states() {
        let f = fixture(features);
        let result = f.core.search(None, "anything");
        if features.search {
            assert!(result.is_ok(), "{name}");
        } else {
            assert_eq!(result.unwrap_err().code, "feature_disabled", "{name}");
        }
    }
}
