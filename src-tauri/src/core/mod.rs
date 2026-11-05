//! The core service: settings, inkboards, tabs and boards, independent of Tauri so it is testable.
mod agents;
mod boards;
mod cleanup;
mod files;
mod search;
mod video;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;
use std::sync::{Arc, Mutex, RwLock};

use crate::agents::McpEndpoint;
use crate::error::{AppError, AppResult};
use crate::events::EventSink;
use crate::features::FeatureSet;
use crate::links::locator::{Locator, MacLocator};
use crate::mcp::{self, McpState};
use crate::settings::{self, Settings, SettingsView};
use crate::trash::Trasher;
use crate::watcher::{self, KnownHashes, WatchHandle};
use crate::workspace::manifest::{TabMeta, WorkspaceManifest, MANIFEST_FILE};
use crate::workspace::{self, tabs, WorkspacePatch, WorkspaceSummary};

pub use agents::RunStarted;
pub use boards::{SaveResult, TabSaveState};
pub use files::{ClipRecord, OpenAction, OpenTarget};
pub use video::{VideoRequest, VideoStarted, MSG_CONTEXT_GONE};

/// Why an inkboard with a running reply or video import can't be renamed (its folder would move).
const MSG_RENAME_BUSY: &str = "Wait for the reply or video import to finish, or stop it, then rename.";

pub struct Core {
    settings_file: PathBuf,
    settings: RwLock<Settings>,
    features: FeatureSet,
    trasher: Box<dyn Trasher>,
    sink: Arc<dyn EventSink>,
    known: Arc<KnownHashes>,
    tab_states: Arc<Mutex<HashMap<PathBuf, TabSaveState>>>,
    open: Mutex<Option<OpenWorkspace>>,
    /// False once `settings_get` reported the root unusable, until a settings save fixes it.
    root_reported_ok: AtomicBool,
    locator: Arc<dyn Locator>,
    /// Serializes read-modify-write of `links.json`.
    links_lock: Mutex<()>,
    /// Serializes read-modify-write of `workspace.json`; shared with the MCP server's `create_tab`.
    manifest_lock: Arc<Mutex<()>>,
    agents: agents::Agents,
    mcp_state: Arc<McpState>,
    mcp_endpoint: OnceLock<McpEndpoint>,
    video: video::VideoJobs,
    search: search::SearchState,
}

struct OpenWorkspace {
    id: String,
    _watch: Option<WatchHandle>,
}

impl Core {
    /// Loads settings; on first launch creates the root and the Welcome inkboard.
    pub fn new(app_support: &Path, trasher: Box<dyn Trasher>, sink: Arc<dyn EventSink>) -> Self {
        let settings_file = settings::settings_path(app_support);
        let (loaded, first_launch) = settings::load(&settings_file);
        let features = FeatureSet::effective(FeatureSet::defaults(), &loaded.features);
        let known = Arc::new(KnownHashes::default());
        let manifest_lock = Arc::new(Mutex::new(()));
        let core = Self {
            settings_file,
            settings: RwLock::new(loaded),
            features,
            trasher,
            mcp_state: Arc::new(McpState::shared(sink.clone(), features, manifest_lock.clone(), known.clone())),
            mcp_endpoint: OnceLock::new(),
            sink,
            known,
            tab_states: Arc::new(Mutex::new(HashMap::new())),
            open: Mutex::new(None),
            root_reported_ok: AtomicBool::new(true),
            locator: Arc::new(MacLocator::default()),
            links_lock: Mutex::new(()),
            manifest_lock,
            agents: agents::Agents::new(app_support),
            video: video::VideoJobs::new(app_support),
            search: search::SearchState::new(app_support.join("search.sqlite")),
        };
        if first_launch {
            core.first_launch();
        }
        core
    }

    fn first_launch(&self) {
        let root = self.root();
        if let Err(err) = std::fs::create_dir_all(&root) {
            tracing::error!(error = %err, root = %root.display(), "could not create the notes folder");
            return;
        }
        if let Err(err) = workspace::ensure_welcome(&root) {
            tracing::error!(error = %err, "could not create the Welcome inkboard");
        }
        let snapshot = self.settings_snapshot();
        if let Err(err) = settings::save(&self.settings_file, &snapshot) {
            tracing::error!(error = %err, "could not save settings");
        }
    }

    pub fn features(&self) -> FeatureSet {
        self.features
    }

    pub fn start_mcp(&self) -> AppResult<()> {
        if self.features.chat && self.features.mcp_canvas_tools {
            let endpoint = mcp::start(self.mcp_state.clone(), &self.agents.run_dir)?;
            let _ = self.mcp_endpoint.set(endpoint);
        }
        Ok(())
    }

    /// The running MCP server's port, token and Claude config; None when the server is off.
    pub fn mcp_endpoint(&self) -> Option<&McpEndpoint> {
        self.mcp_endpoint.get()
    }

    pub fn mcp_reply(&self, id: &str, value: serde_json::Value) -> AppResult<()> {
        self.features.require(crate::features::Feature::McpCanvasTools)?;
        self.mcp_state.reply(id, value)
    }

    fn settings_snapshot(&self) -> Settings {
        self.settings.read().map(|s| s.clone()).unwrap_or_default()
    }

    pub fn root(&self) -> PathBuf {
        self.settings_snapshot().root_folder
    }

    pub fn settings_get(&self) -> SettingsView {
        let settings = self.settings_snapshot();
        let root_ok = crate::paths::check_writable_dir(&settings.root_folder).is_ok();
        self.root_reported_ok.store(root_ok, Ordering::Relaxed);
        let settings = if root_ok {
            let ids = self.recent_workspaces().into_iter().map(|w| w.id).collect();
            Settings { recent_workspaces: ids, ..settings }
        } else {
            settings
        };
        SettingsView { settings, effective_features: self.features, root_ok }
    }

    /// Validates and saves; the last inkboard is the core's and is kept. Changing the root closes the
    /// open inkboard; the UI then rescans.
    pub fn settings_set(&self, next: Settings) -> AppResult<SettingsView> {
        settings::validate(&next)?;
        let current = self.settings_snapshot();
        let next =
            Settings { last_workspace: current.last_workspace, recent_workspaces: current.recent_workspaces, ..next };
        let previous_root = self.root();
        let previous_ok = self.root_reported_ok.load(Ordering::Relaxed);
        settings::save(&self.settings_file, &next)?;
        let root_changed = previous_root != next.root_folder;
        *self.settings.write().map_err(|_| AppError::new("state", "Settings are unavailable"))? = next;
        if root_changed {
            self.close_workspace();
        }
        // A new root, or the missing one chosen again once it is back, gets a Welcome inkboard if empty.
        let root = self.root();
        if (root_changed || !previous_ok) && crate::paths::check_writable_dir(&root).is_ok() {
            workspace::ensure_welcome(&root)?;
        }
        Ok(self.settings_get())
    }

    fn update_settings(&self, change: impl FnOnce(Settings) -> Settings) -> AppResult<()> {
        let next = change(self.settings_snapshot());
        settings::save(&self.settings_file, &next)?;
        *self.settings.write().map_err(|_| AppError::new("state", "Settings are unavailable"))? = next;
        Ok(())
    }

    /// The root, checked to be a writable folder. Only where the user is told about the root (settings,
    /// the inkboard list, creating an inkboard); the hot paths use `root()` and fail on their own.
    fn require_root(&self) -> AppResult<PathBuf> {
        let root = self.root();
        crate::paths::check_writable_dir(&root)?;
        Ok(root)
    }

    /// The recently opened inkboards, newest first. Ones gone from the notes root are left out.
    pub fn recent_workspaces(&self) -> Vec<WorkspaceSummary> {
        let settings = self.settings_snapshot();
        let Ok(found) = workspace::list(&settings.root_folder) else { return Vec::new() };
        let summaries: Vec<WorkspaceSummary> = found.iter().map(|(_, m)| workspace::summary(m)).collect();
        crate::recent::resolve(&settings.recent_workspaces, summaries)
    }

    pub fn recent_clear(&self) -> AppResult<()> {
        self.update_settings(|s| Settings { recent_workspaces: Vec::new(), ..s })
    }

    pub fn workspace_list(&self) -> AppResult<Vec<WorkspaceSummary>> {
        let root = self.require_root()?;
        Ok(workspace::list(&root)?.iter().map(|(_, m)| workspace::summary(m)).collect())
    }

    /// Reads a manifest without closing the open inkboard or canceling in-flight MCP calls.
    pub fn workspace_snapshot(&self, id: &str) -> AppResult<WorkspaceManifest> {
        self.folder_of(id).map(|(_, manifest)| manifest)
    }

    /// Creates an inkboard that chats with the default agent from Settings (03 §2).
    pub fn workspace_create(&self, name: &str) -> AppResult<WorkspaceSummary> {
        let root = self.require_root()?;
        let (_, manifest) = workspace::create(&root, name)?;
        let agent = self.settings_snapshot().default_agent;
        if manifest.agent == agent {
            return Ok(workspace::summary(&manifest));
        }
        let patch = WorkspacePatch { agent: Some(agent), ..Default::default() };
        let (_, manifest) = workspace::update(&root, &manifest.id, &patch)?;
        Ok(workspace::summary(&manifest))
    }

    /// Opens an inkboard: starts the watcher and remembers it as the last inkboard.
    pub fn workspace_open(&self, id: &str) -> AppResult<WorkspaceManifest> {
        let (folder, manifest) = workspace::find(&self.root(), id)?;
        self.close_workspace();
        self.known.remember_file(&folder.join(MANIFEST_FILE));
        let watch = match watcher::watch(
            id.to_string(),
            folder.clone(),
            self.known.clone(),
            self.sink.clone(),
            self.before_merge(folder.clone()),
        ) {
            Ok(handle) => Some(handle),
            Err(err) => {
                tracing::error!(error = %err, "watcher failed; external edits will not appear live");
                None
            }
        };
        *self.open.lock().map_err(|_| AppError::new("state", "Inkboard state is unavailable"))? =
            Some(OpenWorkspace { id: id.to_string(), _watch: watch });
        self.mcp_state.set_workspace(Some((id.to_string(), folder)));
        self.search_warm(id);
        let name = manifest.name.clone();
        self.update_settings(|s| Settings {
            recent_workspaces: crate::recent::push(&s.recent_workspaces, id),
            last_workspace: Some(name),
            ..s
        })?;
        Ok(manifest)
    }

    fn close_workspace(&self) {
        self.mcp_state.set_workspace(None);
        if let Ok(mut open) = self.open.lock() {
            *open = None;
        }
        if let Ok(mut states) = self.tab_states.lock() {
            states.clear();
        }
    }

    pub fn open_workspace_id(&self) -> Option<String> {
        self.open.lock().ok().and_then(|o| o.as_ref().map(|w| w.id.clone()))
    }

    pub fn workspace_update(&self, id: &str, patch: &WorkspacePatch) -> AppResult<WorkspaceManifest> {
        let root = self.require_root()?;
        let renaming = patch.name.is_some();
        let (folder, manifest) = {
            let _manifest = self.manifest_guard()?;
            if renaming && self.has_background_work(id) {
                return Err(AppError::conflict(MSG_RENAME_BUSY));
            }
            workspace::update(&root, id, patch)?
        };
        self.known.remember_file(&folder.join(MANIFEST_FILE));
        if renaming && self.open_workspace_id().as_deref() == Some(id) {
            // The folder moved: restart the watcher on the new path.
            self.workspace_open(id)?;
        }
        Ok(manifest)
    }

    /// An agent run or a video import of the inkboard holds its folder path, so the folder can't move.
    fn has_background_work(&self, workspace_id: &str) -> bool {
        self.agents.busy(workspace_id) || self.video_busy(workspace_id)
    }

    fn manifest_guard(&self) -> AppResult<std::sync::MutexGuard<'_, ()>> {
        self.manifest_lock.lock().map_err(|_| AppError::new("state", "Inkboard state is unavailable"))
    }

    fn folder_of(&self, workspace_id: &str) -> AppResult<(PathBuf, WorkspaceManifest)> {
        workspace::find(&self.root(), workspace_id)
    }

    fn after_manifest_write(&self, folder: &Path) {
        self.known.remember_file(&folder.join(MANIFEST_FILE));
    }

    pub fn tab_create(&self, workspace_id: &str, title: Option<&str>) -> AppResult<TabMeta> {
        let _manifest = self.manifest_guard()?;
        let (folder, manifest) = self.folder_of(workspace_id)?;
        let (_, tab) = tabs::create(&folder, &manifest, title)?;
        self.after_manifest_write(&folder);
        Ok(tab)
    }

    pub fn tab_rename(&self, workspace_id: &str, tab_id: &str, title: &str) -> AppResult<TabMeta> {
        let _manifest = self.manifest_guard()?;
        let (folder, manifest) = self.folder_of(workspace_id)?;
        let (_, tab) = tabs::rename(&folder, &manifest, tab_id, title)?;
        self.after_manifest_write(&folder);
        Ok(tab)
    }

    pub fn tab_duplicate(&self, workspace_id: &str, tab_id: &str) -> AppResult<TabMeta> {
        let _manifest = self.manifest_guard()?;
        let (folder, manifest) = self.folder_of(workspace_id)?;
        let (_, tab) = tabs::duplicate(&folder, &manifest, tab_id)?;
        self.after_manifest_write(&folder);
        Ok(tab)
    }

    pub fn tab_delete(&self, workspace_id: &str, tab_id: &str) -> AppResult<WorkspaceManifest> {
        let _manifest = self.manifest_guard()?;
        let (folder, manifest) = self.folder_of(workspace_id)?;
        let path = folder.join(&manifest.tab(tab_id)?.file);
        let next = tabs::delete(&folder, &manifest, tab_id, self.trasher.as_ref())?;
        self.after_manifest_write(&folder);
        if let Ok(mut states) = self.tab_states.lock() {
            states.remove(&path);
        }
        Ok(next)
    }

    /// The folder of an inkboard, for Reveal in Finder.
    pub fn reveal_target(&self, workspace_id: &str, tab_id: Option<&str>) -> AppResult<PathBuf> {
        let (folder, manifest) = self.folder_of(workspace_id)?;
        match tab_id {
            Some(tab_id) => Ok(folder.join(&manifest.tab(tab_id)?.file)),
            None => Ok(folder),
        }
    }
}
