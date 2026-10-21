use std::io::Write;
use tauri::http::{header::CONTENT_TYPE, Response, StatusCode};

const DEFAULT_OUT: &str = "spike-reports.jsonl";
const DEFAULT_LINK_FILE: &str = "photo.png";

/// Spike self-report: append the page's JSON report to a file; exit when it is final.
#[tauri::command]
fn spike_report(app: tauri::AppHandle, report: String) -> Result<(), String> {
    let out = std::env::var("INK_SPIKE_OUT").unwrap_or_else(|_| DEFAULT_OUT.into());
    let mut f = std::fs::OpenOptions::new().create(true).append(true).open(&out).map_err(|e| e.to_string())?;
    writeln!(f, "{report}").map_err(|e| e.to_string())?;
    let is_final = serde_json::from_str::<serde_json::Value>(&report)
        .ok()
        .and_then(|v| v.get("final").and_then(|f| f.as_bool()))
        .unwrap_or(false);
    if is_final && std::env::var("INK_SPIKE_STAY").is_err() {
        app.exit(0);
    }
    Ok(())
}

/// inklink://localhost/<linkId>: serves only the one registered test link (02 §7.5 in miniature).
fn serve_link(path: &str) -> Response<Vec<u8>> {
    let id = path.trim_start_matches('/');
    let not_found = || Response::builder().status(StatusCode::NOT_FOUND).body(Vec::new()).unwrap();
    if id != "lnk_test1" {
        return not_found();
    }
    let file = std::env::var("INK_LINK_FILE").unwrap_or_else(|_| DEFAULT_LINK_FILE.into());
    match std::fs::read(file) {
        Ok(bytes) => Response::builder().header(CONTENT_TYPE, "image/png").body(bytes).unwrap(),
        Err(_) => not_found(),
    }
}

pub fn run() {
    tauri::Builder::default()
        .register_asynchronous_uri_scheme_protocol("inklink", |_ctx, request, responder| {
            let path = request.uri().path().to_string();
            std::thread::spawn(move || responder.respond(serve_link(&path)));
        })
        .invoke_handler(tauri::generate_handler![spike_report])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
