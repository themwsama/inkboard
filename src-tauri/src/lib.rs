//! Inkboard core: builder, plugins, state, and command registration.
pub mod agents;
pub mod assets;
pub mod board;
mod commands;
pub mod core;
pub mod error;
pub mod events;
pub mod features;
pub mod links;
pub mod logging;
pub mod mcp;
mod menu;
pub mod mirror;
mod pasteboard;
pub mod paths;
mod recent;
pub mod search;
pub mod settings;
pub mod trash;
pub mod video;
pub mod watcher;
pub mod workspace;

use std::path::Path;
use std::sync::Arc;

use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, Runtime};

use crate::core::Core;
use crate::events::EventSink;

struct TauriSink<R: Runtime>(AppHandle<R>);

impl<R: Runtime> EventSink for TauriSink<R> {
    fn emit(&self, event: &str, payload: Value) {
        if let Err(err) = self.0.emit(event, payload) {
            tracing::error!(error = %err, event, "could not emit an event");
        }
    }
}

/// Lets the asset protocol serve generated files under the current root (08 §3).
pub(crate) fn allow_asset_root<R: Runtime>(app: &AppHandle<R>, root: &Path) {
    if let Err(err) = app.asset_protocol_scope().allow_directory(root, true) {
        tracing::warn!(error = %err, "could not widen the asset scope");
    }
}

pub fn app_support_dir() -> std::path::PathBuf {
    paths::home_dir().join("Library/Application Support/Inkboard")
}

pub fn run() {
    logging::init();
    tracing::info!(version = env!("CARGO_PKG_VERSION"), "Inkboard starting");
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let support = app_support_dir();
            std::fs::create_dir_all(&support)?;
            let sink: Arc<dyn EventSink> = Arc::new(TauriSink(app.handle().clone()));
            let core = Arc::new(Core::new(&support, Box::new(trash::SystemTrash), sink));
            core.set_search_path(search::default_path());
            core.attach();
            if let Err(error) = core.start_mcp() {
                tracing::error!(%error, "canvas tools are unavailable; Inkboard will still open");
            }
            allow_asset_root(app.handle(), &core.root());
            app.set_menu(menu::build(app.handle(), core.features(), &core.recent_workspaces())?)?;
            app.manage(core);
            Ok(())
        })
        .on_menu_event(menu::handle)
        .register_asynchronous_uri_scheme_protocol(links::protocol::SCHEME, |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            let path = request.uri().path().to_string();
            // Reading a large image must not block the webview's protocol thread (F2).
            std::thread::spawn(move || responder.respond(app.state::<Arc<Core>>().inklink_response(&path)));
        })
        .invoke_handler(tauri::generate_handler![
            commands::settings_get,
            commands::settings_set,
            commands::workspace_list,
            commands::workspace_create,
            commands::workspace_open,
            commands::workspace_snapshot,
            commands::workspace_update,
            commands::tab_create,
            commands::tab_rename,
            commands::tab_duplicate,
            commands::tab_delete,
            commands::board_load,
            commands::board_save,
            commands::board_backups,
            commands::board_restore,
            commands::reveal_in_finder,
            commands::export_write,
            commands::log_write,
            commands::link_add,
            commands::link_resolve,
            commands::assets_cleanup_scan,
            commands::assets_cleanup_apply,
            commands::link_relocate,
            commands::link_records,
            commands::link_source,
            commands::asset_save,
            commands::asset_copy,
            commands::asset_path,
            commands::asset_open,
            commands::clipboard_files,
            commands::agent_send,
            commands::agent_stop,
            commands::agent_history,
            commands::agent_new_chat,
            commands::agent_check,
            commands::agent_login,
            commands::mcp_reply,
            commands::video_import,
            commands::video_retry,
            commands::video_cancel,
            commands::search,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Inkboard")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                // No agent outlives the app (05 §1).
                app.state::<Arc<Core>>().agent_shutdown();
            }
        });
}
