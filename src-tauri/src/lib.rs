//! Inkboard core: builder, plugins, state, and command registration.
pub mod board;
mod commands;
pub mod core;
pub mod error;
pub mod events;
pub mod features;
pub mod logging;
mod menu;
pub mod mirror;
pub mod paths;
pub mod settings;
pub mod trash;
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
            let core = Core::new(&support, Box::new(trash::SystemTrash), sink);
            allow_asset_root(app.handle(), &core.root());
            app.set_menu(menu::build(app.handle(), core.features())?)?;
            app.manage(core);
            Ok(())
        })
        .on_menu_event(menu::handle)
        .invoke_handler(tauri::generate_handler![
            commands::settings_get,
            commands::settings_set,
            commands::workspace_list,
            commands::workspace_create,
            commands::workspace_open,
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
        ])
        .run(tauri::generate_context!())
        .expect("error while running Inkboard");
}
