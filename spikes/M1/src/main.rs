//! M1 spike: rmcp streamable-HTTP MCP server on axum with the 05 §5 auth middleware.
use std::{io::Write, net::SocketAddr, os::unix::fs::OpenOptionsExt, sync::Arc};

use axum::{
    body::Body,
    extract::{Request, State},
    http::{header, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    Router,
};
use rmcp::{
    handler::server::{router::tool::ToolRouter, wrapper::Parameters},
    model::{Implementation, ServerCapabilities, ServerConfig},
    schemars, tool, tool_handler, tool_router,
    transport::streamable_http_server::{
        session::local::LocalSessionManager, StreamableHttpServerConfig, StreamableHttpService,
    },
    ServerHandler,
};
use serde::Deserialize;
use subtle::ConstantTimeEq;

/// Output files go in $M1_DIR (default: the current directory).
fn out_path(name: &str) -> std::path::PathBuf {
    std::path::Path::new(&std::env::var("M1_DIR").unwrap_or_else(|_| ".".into())).join(name)
}

#[derive(Clone)]
struct Auth {
    token: Arc<String>,
    host: Arc<String>,
}

/// Rejects a request unless the bearer matches, Host is exactly 127.0.0.1:<port>, and no Origin is sent.
async fn auth(State(a): State<Auth>, req: Request, next: Next) -> Response {
    let h = req.headers();
    if h.contains_key(header::ORIGIN) {
        return (StatusCode::FORBIDDEN, "origin not allowed").into_response();
    }
    if h.get(header::HOST).and_then(|v| v.to_str().ok()) != Some(a.host.as_str()) {
        return (StatusCode::FORBIDDEN, "bad host").into_response();
    }
    let bearer = h
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .unwrap_or("");
    if !bool::from(bearer.as_bytes().ct_eq(a.token.as_bytes())) {
        return Response::builder().status(StatusCode::UNAUTHORIZED).body(Body::from("unauthorized")).unwrap();
    }
    next.run(req).await
}

fn log_call(tool: &str, args: serde_json::Value) {
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(out_path("m1-calls.jsonl")) {
        let _ = writeln!(f, "{}", serde_json::json!({ "tool": tool, "args": args }));
    }
}

#[derive(Deserialize, schemars::JsonSchema)]
struct AddTextArgs {
    /// Tab id, title, or mirror path.
    tab: String,
    /// The text to place on the canvas.
    text: String,
}

#[derive(Clone)]
struct Inkboard {
    tool_router: ToolRouter<Self>,
}

#[tool_router]
impl Inkboard {
    fn new() -> Self {
        Self { tool_router: Self::tool_router() }
    }

    #[tool(description = "List the tabs of the open inkboard")]
    fn list_tabs(&self) -> String {
        log_call("list_tabs", serde_json::json!({}));
        serde_json::json!([{ "id": "t_8c1d", "title": "Lecture 1", "mirror": "tabs/lecture-1.md", "items": 3 }]).to_string()
    }

    #[tool(description = "Add a text item to a tab")]
    fn add_text(&self, Parameters(args): Parameters<AddTextArgs>) -> String {
        log_call("add_text", serde_json::json!({ "tab": args.tab, "text": args.text }));
        serde_json::json!({ "id": "shape:text_m1" }).to_string()
    }
}

#[tool_handler]
impl ServerHandler for Inkboard {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(Implementation::new("inkboard", "0.0.1"))
            .with_instructions("Inkboard canvas tools (M1 spike).")
    }
}

fn random_token() -> String {
    let mut buf = [0u8; 32];
    std::fs::File::open("/dev/urandom").and_then(|mut f| std::io::Read::read_exact(&mut f, &mut buf)).expect("urandom");
    buf.iter().map(|b| format!("{b:02x}")).collect()
}

#[tokio::main]
async fn main() {
    let port: u16 = std::env::var("M1_PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(0);
    let listener = tokio::net::TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], port))).await.unwrap();
    let addr = listener.local_addr().unwrap();
    let token = std::env::var("M1_TOKEN").unwrap_or_else(|_| random_token());
    let auth_state = Auth { token: Arc::new(token.clone()), host: Arc::new(format!("127.0.0.1:{}", addr.port())) };

    let mcp = StreamableHttpService::new(
        || Ok(Inkboard::new()),
        LocalSessionManager::default().into(),
        StreamableHttpServerConfig::default(),
    );
    let app = Router::new()
        .nest_service("/mcp", mcp)
        .layer(middleware::from_fn_with_state(auth_state, auth));

    let run = serde_json::json!({ "url": format!("http://{addr}/mcp"), "port": addr.port(), "token": token });
    // Created 0600 so the token is never readable by other users, not even briefly.
    let mut f = std::fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .mode(0o600)
        .open(out_path("m1-run.json"))
        .unwrap();
    f.write_all(run.to_string().as_bytes()).unwrap();
    eprintln!("M1 listening on http://{addr}/mcp");
    axum::serve(listener, app).await.unwrap();
}
