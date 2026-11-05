//! The macOS menu bar (01 §14). Items of a feature that is off are left out. Clicks reach the UI as
//! `menu-action { id }`; key presses are handled by the page first (WebKit forwards unhandled ones).
use tauri::menu::{AboutMetadata, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Emitter, Runtime};
use tauri_plugin_opener::OpenerExt;

use crate::core::Core;
use crate::features::{Feature, FeatureSet};
use crate::workspace::WorkspaceSummary;
use std::sync::Arc;
use tauri::Manager;

/// Menu id of an Open Recent entry is `recent:<inkboard id>`; the UI opens it like the switcher does.
pub const RECENT_PREFIX: &str = "recent:";
const CLEAR_RECENT: &str = "clear-recent";

type Item<'a> = (&'a str, &'a str, Option<&'a str>);

fn items<R: Runtime>(app: &AppHandle<R>, list: &[Item]) -> tauri::Result<Vec<MenuItem<R>>> {
    list.iter().map(|(id, label, accel)| MenuItem::with_id(app, *id, *label, true, *accel)).collect()
}

fn submenu<R: Runtime>(app: &AppHandle<R>, title: &str, list: &[Item]) -> tauri::Result<Submenu<R>> {
    let built = items(app, list)?;
    let refs: Vec<&dyn tauri::menu::IsMenuItem<R>> =
        built.iter().map(|i| i as &dyn tauri::menu::IsMenuItem<R>).collect();
    Submenu::with_items(app, title, true, &refs)
}

pub fn build<R: Runtime>(
    app: &AppHandle<R>,
    features: FeatureSet,
    recent: &[WorkspaceSummary],
) -> tauri::Result<Menu<R>> {
    let about = PredefinedMenuItem::about(app, Some("About Inkboard"), Some(AboutMetadata::default()))?;
    let settings = MenuItem::with_id(app, "settings", "Settings…", true, Some("CmdOrCtrl+,"))?;
    let app_menu = Submenu::with_items(
        app,
        "Inkboard",
        true,
        &[
            &about,
            &PredefinedMenuItem::separator(app)?,
            &settings,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::quit(app, None)?,
        ],
    )?;
    let first = items(
        app,
        &[
            ("new-inkboard", "New Inkboard", Some("CmdOrCtrl+Shift+N")),
            ("new-tab", "New Tab", Some("CmdOrCtrl+T")),
            ("open-inkboard", "Open Inkboard…", Some("CmdOrCtrl+O")),
        ],
    )?;
    let open_recent = recent_menu(app, recent)?;
    let mut later: Vec<Item> = vec![];
    if features.is_on(Feature::YoutubeImport) {
        later.push(("import-video", "Import Video…", Some("CmdOrCtrl+Shift+I")));
    }
    later.push(("reveal", "Reveal in Finder", Some("CmdOrCtrl+Shift+R")));
    if features.is_on(Feature::Export) {
        later.push(("export-pdf", "Export Tab as PDF…", None));
        later.push(("export-png", "Export Tab as PNG…", None));
    }
    let later = items(app, &later)?;
    let mut file_list: Vec<&dyn tauri::menu::IsMenuItem<R>> =
        first.iter().map(|i| i as &dyn tauri::menu::IsMenuItem<R>).collect();
    file_list.push(&open_recent);
    file_list.extend(later.iter().map(|i| i as &dyn tauri::menu::IsMenuItem<R>));
    let file = Submenu::with_items(app, "File", true, &file_list)?;
    let edit = edit_menu(app, features)?;
    let format = submenu(
        app,
        "Format",
        &[
            ("format-bold", "Bold", Some("CmdOrCtrl+B")),
            ("format-italic", "Italic", Some("CmdOrCtrl+I")),
            ("format-underline", "Underline", Some("CmdOrCtrl+U")),
            ("format-strike", "Strikethrough", Some("CmdOrCtrl+Shift+X")),
            ("format-highlight", "Highlight", Some("CmdOrCtrl+Shift+H")),
            ("format-bigger", "Bigger", Some("CmdOrCtrl+Shift+.")),
            ("format-smaller", "Smaller", Some("CmdOrCtrl+Shift+,")),
            ("format-bullets", "Bullets", Some("CmdOrCtrl+Shift+8")),
            ("format-numbers", "Numbers", Some("CmdOrCtrl+Shift+7")),
            ("format-checklist", "Checklist", None),
        ],
    )?;
    let mut view_items: Vec<Item> = vec![("toggle-sidebar", "Toggle Sidebar", Some("CmdOrCtrl+\\"))];
    if features.is_on(Feature::Chat) {
        view_items.push(("toggle-chat", "Toggle Chat", Some("CmdOrCtrl+J")));
    }
    view_items.extend([
        ("zoom-in", "Zoom In", Some("CmdOrCtrl+=")),
        ("zoom-out", "Zoom Out", Some("CmdOrCtrl+-")),
        ("zoom-reset", "Actual Size", Some("CmdOrCtrl+0")),
    ]);
    let view = submenu(app, "View", &view_items)?;
    let window = Submenu::with_items(
        app,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::maximize(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::fullscreen(app, None)?,
            &PredefinedMenuItem::close_window(app, None)?,
        ],
    )?;
    let help = submenu(app, "Help", &[("show-tour", "Show tour", None), ("reveal-logs", "Reveal Logs", None)])?;
    Menu::with_items(app, &[&app_menu, &file, &edit, &format, &view, &window, &help])
}

/// File → Open Recent: the names newest first, then Clear Menu. Empty, both are disabled (01 §14).
fn recent_menu<R: Runtime>(app: &AppHandle<R>, recent: &[WorkspaceSummary]) -> tauri::Result<Submenu<R>> {
    let mut entries: Vec<MenuItem<R>> = recent
        .iter()
        .map(|w| MenuItem::with_id(app, format!("{RECENT_PREFIX}{}", w.id), &w.name, true, None::<&str>))
        .collect::<tauri::Result<_>>()?;
    if entries.is_empty() {
        entries.push(MenuItem::with_id(app, "no-recent", "No Recent Inkboards", false, None::<&str>)?);
    }
    let separator = PredefinedMenuItem::separator(app)?;
    let clear = MenuItem::with_id(app, CLEAR_RECENT, "Clear Menu", !recent.is_empty(), None::<&str>)?;
    let mut list: Vec<&dyn tauri::menu::IsMenuItem<R>> =
        entries.iter().map(|i| i as &dyn tauri::menu::IsMenuItem<R>).collect();
    list.extend([&separator as &dyn tauri::menu::IsMenuItem<R>, &clear]);
    Submenu::with_items(app, "Open Recent", true, &list)
}

/// Rebuilds the menu bar so Open Recent follows the core's list (after open, create, rename, root change).
pub fn refresh<R: Runtime>(app: &AppHandle<R>) {
    let handle = app.clone();
    let result = app.run_on_main_thread(move || {
        let core = handle.state::<Arc<Core>>();
        let menu = build(&handle, core.features(), &core.recent_workspaces());
        if let Err(err) = menu.and_then(|m| handle.set_menu(m).map(|_| ())) {
            tracing::error!(error = %err, "could not rebuild the menu");
        }
    });
    if let Err(err) = result {
        tracing::error!(error = %err, "could not rebuild the menu");
    }
}

fn edit_menu<R: Runtime>(app: &AppHandle<R>, features: FeatureSet) -> tauri::Result<Submenu<R>> {
    let history = items(app, &[("undo", "Undo", Some("CmdOrCtrl+Z")), ("redo", "Redo", Some("CmdOrCtrl+Shift+Z"))])?;
    let actions = items(app, &[("duplicate", "Duplicate", Some("CmdOrCtrl+D")), ("delete", "Delete", None)])?;
    let separator = PredefinedMenuItem::separator(app)?;
    let (cut, copy, paste) = (
        PredefinedMenuItem::cut(app, None)?,
        PredefinedMenuItem::copy(app, None)?,
        PredefinedMenuItem::paste(app, None)?,
    );
    let select_all = PredefinedMenuItem::select_all(app, None)?;
    let search_separator = PredefinedMenuItem::separator(app)?;
    let find = items(
        app,
        &[("find", "Find", Some("CmdOrCtrl+F")), ("find-in-inkboard", "Find in Inkboard", Some("CmdOrCtrl+Shift+F"))],
    )?;
    let mut list: Vec<&dyn tauri::menu::IsMenuItem<R>> =
        vec![&history[0], &history[1], &separator, &cut, &copy, &paste, &actions[0], &actions[1], &select_all];
    if features.is_on(Feature::Search) {
        list.extend([&search_separator as &dyn tauri::menu::IsMenuItem<R>, &find[0], &find[1]]);
    }
    Submenu::with_items(app, "Edit", true, &list)
}

pub fn handle<R: Runtime>(app: &AppHandle<R>, event: tauri::menu::MenuEvent) {
    let id = event.id().as_ref();
    if id == "reveal-logs" {
        if let Err(err) = app.opener().open_path(crate::logging::log_dir().to_string_lossy(), None::<&str>) {
            tracing::error!(error = %err, "could not open the log folder");
        }
        return;
    }
    if id == CLEAR_RECENT {
        match app.state::<Arc<Core>>().recent_clear() {
            Ok(()) => refresh(app),
            Err(err) => tracing::error!(error = %err, "could not clear the recent inkboards"),
        }
        return;
    }
    if let Err(err) = app.emit("menu-action", serde_json::json!({ "id": id })) {
        tracing::error!(error = %err, "could not send a menu action");
    }
}
