//! The import queue (06 §1): jobs run one at a time on a worker thread, report `video-progress`,
//! can be cancelled and retried, and end with the notes step (06 §3) when it was asked for.
use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, RwLock, Weak};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::Core;
use crate::agents::prompt::ChatContext;
use crate::agents::{history, AgentId};
use crate::error::{AppError, AppResult};
use crate::features::Feature;
use crate::video::job::{self, JobContext, JobError, Step};
use crate::video::process::Cancel;
use crate::video::sidecars::{self, Sidecars};
use crate::video::url::{self as video_url, VideoUrl};

const POLL: Duration = Duration::from_millis(200);
/// How much of `context.md` `get_video_context` returns (05 §5.1).
const CONTEXT_BYTES: usize = 20 * 1024;
pub const MSG_CONTEXT_GONE: &str = "Video context deleted or moved";

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoRequest {
    pub url: String,
    #[serde(default)]
    pub write_notes: bool,
    #[serde(default = "yes")]
    pub keep_context: bool,
    /// `claude` or `codex`; the inkboard's agent when absent.
    pub agent: Option<String>,
}

fn yes() -> bool {
    true
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoStarted {
    pub job_id: String,
    pub video_id: String,
}

#[derive(Clone)]
struct Job {
    id: String,
    workspace_id: String,
    folder: PathBuf,
    video: VideoUrl,
    write_notes: bool,
    keep_context: bool,
    agent: AgentId,
    cancel: Arc<Cancel>,
}

/// The queue and the worker's state.
pub(super) struct VideoJobs {
    queue: Mutex<VecDeque<Job>>,
    running: Mutex<Option<Job>>,
    /// Ended jobs, kept so Retry can run them again.
    ended: Mutex<HashMap<String, Job>>,
    worker: AtomicBool,
    sidecars: RwLock<Sidecars>,
    pub(super) me: std::sync::OnceLock<Weak<Core>>,
}

impl VideoJobs {
    /// Clears the worker flag and the running job after the worker died, returning that job.
    fn abandon_worker(&self) -> Option<Job> {
        let job = match self.running.lock() {
            Ok(mut running) => running.take(),
            Err(poisoned) => poisoned.into_inner().take(),
        };
        // Under the queue lock, like `next_job`, so an enqueue cannot interleave.
        let _queue = self.queue.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        self.worker.store(false, Ordering::SeqCst);
        job
    }

    pub(super) fn new(app_support: &Path) -> Self {
        Self {
            queue: Mutex::new(VecDeque::new()),
            running: Mutex::new(None),
            ended: Mutex::new(HashMap::new()),
            worker: AtomicBool::new(false),
            sidecars: RwLock::new(Sidecars::discover(app_support)),
            me: std::sync::OnceLock::new(),
        }
    }
}

fn state_error() -> AppError {
    AppError::new("state", "Video import state is unavailable")
}

/// The notes prompt of 06 §3.
fn notes_prompt(id: &str, tab_title: &str, title: &str, url: &str, minutes: u64, agent: AgentId) -> String {
    format!(
        "Write study notes for the video in videos/{id}/ onto the tab \"{tab_title}\".\n\
1. Read videos/{id}/context.md. Look at the frames listed there that show slides,\n   diagrams, equations or code (open the images).\n\
2. In context.md under \"## Frames\", add a one-line description after each frame you viewed.\n\
3. Call add_sheet once with Markdown notes:\n   # {title}\n   YouTube · {minutes} min · notes by {agent}\n\
   ## Key ideas — 4–8 bullets, ==highlight== the single most important phrase\n\
   ## Timeline — one bullet per chapter or major moment: \"[mm:ss]({url}&t=<sec>s) what happens\"\n\
   ## On screen — what the important frames show\n   ## Questions to review — 2–4 questions\n\
4. If there is a natural diagram (a process, a cycle, a hierarchy), call add_diagram next\n   to the sheet.\n\
Keep body text at the default size.",
        agent = agent.label()
    )
}

impl Core {
    /// Gives the core a handle to itself, for the import worker and the MCP video tools, and sets
    /// up yt-dlp in the background. Call once, right after `Core::new`.
    pub fn attach(self: &Arc<Self>) {
        let _ = self.video.me.set(Arc::downgrade(self));
        let weak = Arc::downgrade(self);
        self.mcp_state.set_video_host(Box::new(move |workspace_id: &str, url: &str, write_notes: bool| {
            let core = weak.upgrade().ok_or_else(state_error)?;
            let request = VideoRequest { url: url.into(), write_notes, keep_context: true, agent: None };
            Ok(json!(core.video_import(workspace_id, &request)?))
        }));
        let weak = Arc::downgrade(self);
        self.mcp_state.set_search_host(Box::new(move |workspace_id: &str, query: &str| {
            weak.upgrade().ok_or_else(state_error)?.search_for_agent(workspace_id, query)
        }));
        if self.features.youtube_import {
            let core = Arc::downgrade(self);
            std::thread::spawn(move || {
                if let Some(core) = core.upgrade() {
                    core.prepare_sidecars(false);
                }
            });
        }
    }

    /// Installs yt-dlp into Application Support and, at most daily, updates it (06 §4).
    fn prepare_sidecars(&self, force_update: bool) {
        let sidecars = self.video_sidecars();
        if let Err(error) = sidecars::install_yt_dlp(&sidecars::bundled("yt-dlp"), &sidecars.yt_dlp) {
            tracing::warn!(%error, "yt-dlp is not installed");
            return;
        }
        if force_update || self.settings_snapshot().yt_dlp_auto_update {
            sidecars::update_yt_dlp(&sidecars, &self.agents.run_dir, force_update, &Cancel::default());
        }
    }

    pub fn video_sidecars(&self) -> Sidecars {
        self.video.sidecars.read().map(|s| s.clone()).unwrap_or_else(|_| Sidecars::discover(Path::new("/")))
    }

    /// Points the import at other tools: tests use fakes.
    pub fn set_video_sidecars(&self, sidecars: Sidecars) {
        if let Ok(mut current) = self.video.sidecars.write() {
            *current = sidecars;
        }
    }

    pub fn video_import(&self, workspace_id: &str, request: &VideoRequest) -> AppResult<VideoStarted> {
        self.features.require(Feature::YoutubeImport)?;
        let video = video_url::parse(&request.url)?;
        let (folder, manifest) = self.folder_of(workspace_id)?;
        crate::paths::safe_join(&folder, &format!("videos/{}", video.id))?;
        let agent = match request.agent.as_deref() {
            Some(agent) => AgentId::parse(agent)?,
            None => AgentId::parse(&manifest.agent).unwrap_or(AgentId::Claude),
        };
        let job = Job {
            id: format!("v_{}", &uuid::Uuid::new_v4().simple().to_string()[..12]),
            workspace_id: workspace_id.to_string(),
            folder,
            video,
            write_notes: request.write_notes && self.features.chat && self.features.mcp_canvas_tools,
            keep_context: request.keep_context,
            agent,
            cancel: Arc::new(Cancel::default()),
        };
        let started = VideoStarted { job_id: job.id.clone(), video_id: job.video.id.clone() };
        self.enqueue(job)?;
        Ok(started)
    }

    pub fn video_retry(&self, job_id: &str) -> AppResult<VideoStarted> {
        self.features.require(Feature::YoutubeImport)?;
        let job = self
            .video
            .ended
            .lock()
            .map_err(|_| state_error())?
            .remove(job_id)
            .ok_or_else(|| AppError::not_found("That import can't be retried"))?;
        let job = Job { cancel: Arc::new(Cancel::default()), ..job };
        let started = VideoStarted { job_id: job.id.clone(), video_id: job.video.id.clone() };
        self.enqueue(job)?;
        Ok(started)
    }

    pub fn video_cancel(&self, job_id: &str) -> AppResult<()> {
        self.features.require(Feature::YoutubeImport)?;
        let queued = {
            let mut queue = self.video.queue.lock().map_err(|_| state_error())?;
            let index = queue.iter().position(|j| j.id == job_id);
            index.and_then(|i| queue.remove(i))
        };
        if let Some(job) = queued {
            self.progress(&job, None, "cancelled", "Cancelled");
            self.remember_ended(job);
            return Ok(());
        }
        match self.video.running.lock().map_err(|_| state_error())?.as_ref() {
            Some(job) if job.id == job_id => {
                job.cancel.cancel();
                Ok(())
            }
            _ => Err(AppError::not_found("That import is not running")),
        }
    }

    /// True when a job of the inkboard is queued or running.
    pub(super) fn video_busy(&self, workspace_id: &str) -> bool {
        let queued = self.video.queue.lock().map(|q| q.iter().any(|j| j.workspace_id == workspace_id));
        let running = self.video.running.lock().map(|r| r.as_ref().is_some_and(|j| j.workspace_id == workspace_id));
        queued.unwrap_or(true) || running.unwrap_or(true)
    }

    /// True when no job is queued or running.
    pub fn video_idle(&self) -> bool {
        !self.video.worker.load(Ordering::SeqCst)
    }

    fn enqueue(&self, job: Job) -> AppResult<()> {
        let me = self.video.me.get().cloned().ok_or_else(state_error)?;
        self.progress(&job, None, "queued", "");
        let id = job.id.clone();
        self.video.queue.lock().map_err(|_| state_error())?.push_back(job);
        if !self.video.worker.swap(true, Ordering::SeqCst) {
            let spawned = std::thread::Builder::new().name("video-import".into()).spawn(move || worker(me));
            if let Err(err) = spawned {
                // No worker exists, so the flag must not claim one, and the job must not wait for it.
                self.video.worker.store(false, Ordering::SeqCst);
                if let Ok(mut queue) = self.video.queue.lock() {
                    queue.retain(|queued| queued.id != id);
                }
                return Err(AppError::io("start the video import", &err));
            }
        }
        Ok(())
    }

    fn next_job(&self) -> Option<Job> {
        let mut queue = self.video.queue.lock().ok()?;
        let job = queue.pop_front();
        if job.is_none() {
            // Cleared under the queue lock, so an enqueue right now starts a new worker.
            self.video.worker.store(false, Ordering::SeqCst);
        }
        if let Ok(mut running) = self.video.running.lock() {
            running.clone_from(&job);
        }
        job
    }

    fn remember_ended(&self, job: Job) {
        if let Ok(mut ended) = self.video.ended.lock() {
            ended.insert(job.id.clone(), job);
        }
    }

    fn progress(&self, job: &Job, step: Option<Step>, status: &str, detail: &str) {
        self.sink.emit(
            "video-progress",
            json!({
                "jobId": job.id, "workspaceId": job.workspace_id, "videoId": job.video.id,
                "step": step.map(Step::key), "status": status, "detail": detail,
            }),
        );
    }

    fn run_job(&self, job: &Job) {
        let sidecars = self.video_sidecars();
        let current = Mutex::new(Step::Meta);
        let report = |step: Step, detail: &str| {
            let mut current = current.lock().expect("step");
            if *current != step {
                self.progress(job, Some(*current), "done", "");
                *current = step;
            }
            self.progress(job, Some(step), "active", detail);
        };
        let context = JobContext {
            video: &job.video,
            dir: job.folder.join("videos").join(&job.video.id),
            sidecars: &sidecars,
            whisper: self.features.whisper_fallback,
            cancel: &job.cancel,
            progress: &report,
            now: crate::board::now_iso(),
        };
        let mut result = job::run(&context);
        if let Err(JobError::Extractor(stderr)) = &result {
            tracing::warn!(%stderr, "yt-dlp extractor failed; updating once");
            let step = *current.lock().expect("step");
            report(step, job::MSG_UPDATING);
            self.prepare_sidecars(true);
            result = job::run(&context);
        }
        let step = *current.lock().expect("step");
        let meta = match result {
            Ok(meta) => meta,
            Err(JobError::Cancelled) => return self.progress(job, Some(step), "cancelled", "Cancelled"),
            Err(error) => return self.progress(job, Some(step), "failed", &error.message()),
        };
        self.progress(job, Some(step), "done", "");
        if !job.write_notes {
            return self.finish(job, None, "Context saved for chat");
        }
        match self.write_notes(job, &context.dir, meta) {
            Ok(tab_id) => {
                if !job.keep_context {
                    trim_context(&context.dir, &job.folder, &job.video.id, &tab_id);
                }
                self.finish(job, Some(tab_id), "Notes ready · context.md saved for chat");
            }
            Err(JobError::Cancelled) => self.progress(job, Some(Step::Notes), "cancelled", "Cancelled"),
            Err(error) => self.progress(job, Some(Step::Notes), "failed", &error.message()),
        }
    }

    fn finish(&self, job: &Job, notes_tab_id: Option<String>, message: &str) {
        self.sink.emit(
            "video-progress",
            json!({
                "jobId": job.id, "workspaceId": job.workspace_id, "videoId": job.video.id,
                "step": null, "status": "done", "detail": message, "notesTabId": notes_tab_id,
            }),
        );
    }

    /// Step 9: the `Video: <title>` tab, then an agent run that fills it through MCP.
    fn write_notes(&self, job: &Job, dir: &Path, mut meta: crate::video::context::Meta) -> Result<String, JobError> {
        let failed = |e: AppError| JobError::Failed(e.message);
        self.progress(job, Some(Step::Notes), "active", job.agent.label());
        let (_, manifest) = self.folder_of(&job.workspace_id).map_err(failed)?;
        let existing = meta.notes_tab_id.as_ref().and_then(|id| manifest.tabs.iter().find(|t| &t.id == id)).cloned();
        let tab = match existing {
            Some(tab) => tab,
            None => {
                let tab =
                    self.tab_create(&job.workspace_id, Some(&format!("Video: {}", meta.title))).map_err(failed)?;
                self.sink.emit("workspace-changed", json!({ "workspaceId": job.workspace_id }));
                meta.notes_tab_id = Some(tab.id.clone());
                job::write_meta(dir, &meta)?;
                tab
            }
        };
        while self.agents.busy(&job.workspace_id) {
            if job.cancel.is_cancelled() {
                return Err(JobError::Cancelled);
            }
            std::thread::sleep(POLL);
        }
        let prompt = notes_prompt(&meta.id, &tab.title, &meta.title, &meta.url, meta.minutes(), job.agent);
        let context = ChatContext { tab_id: Some(tab.id.clone()), selection: Vec::new() };
        let run = self.agent_send(&job.workspace_id, job.agent.key(), &prompt, &context).map_err(failed)?;
        while self.agents.busy(&job.workspace_id) {
            if job.cancel.is_cancelled() {
                let _ = self.agent_stop(&run.run_id);
            }
            std::thread::sleep(POLL);
        }
        if job.cancel.is_cancelled() {
            return Err(JobError::Cancelled);
        }
        let messages = history::load(&job.folder, job.agent).unwrap_or_default();
        let reply = messages.iter().rev().find(|m| m.run_id.as_deref() == Some(run.run_id.as_str()));
        match reply.and_then(|m| m.error.clone()) {
            Some(error) => Err(JobError::Failed(error)),
            None => Ok(tab.id),
        }
    }

    /// `get_video_context` (05 §5.1): a video by id or title, its `context.md` path and first 20 KB.
    pub fn video_context(folder: &Path, video: &str) -> AppResult<Value> {
        let videos = crate::paths::safe_join(folder, "videos")?;
        let mut ids: Vec<String> = std::fs::read_dir(&videos)
            .into_iter()
            .flatten()
            .flatten()
            .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
            .filter_map(|e| e.file_name().into_string().ok())
            .filter(|id| video_url::is_video_id(id))
            .collect();
        ids.sort();
        let wanted = video.trim();
        let id = ids
            .into_iter()
            .find(|id| {
                id == wanted
                    || job::read_meta(&videos.join(id)).is_some_and(|m| {
                        m.title.eq_ignore_ascii_case(wanted) || format!("Video: {}", m.title) == wanted
                    })
            })
            .ok_or_else(|| AppError::not_found("No imported video has that id or title"))?;
        let rel = format!("videos/{id}/context.md");
        let path = crate::paths::safe_join(folder, &rel)?;
        let meta = std::fs::symlink_metadata(&path).map_err(|_| AppError::not_found(MSG_CONTEXT_GONE))?;
        if !meta.is_file() {
            return Err(AppError::not_found(MSG_CONTEXT_GONE));
        }
        use std::io::Read;
        let mut bytes = Vec::with_capacity(CONTEXT_BYTES);
        std::fs::File::open(&path)
            .and_then(|f| f.take(CONTEXT_BYTES as u64).read_to_end(&mut bytes))
            .map_err(|_| AppError::not_found(MSG_CONTEXT_GONE))?;
        let mut text = String::from_utf8_lossy(&bytes).into_owned();
        if text.ends_with('\u{FFFD}') {
            text.pop();
        }
        Ok(json!({ "id": id, "path": rel, "truncated": meta.len() as usize > CONTEXT_BYTES, "context": text }))
    }
}

/// The imported videos whose notes tab is `tab_id`, for the chat's `videos:` context line (05 §4).
pub(super) fn videos_of_tab(folder: &Path, tab_id: &str) -> Vec<crate::agents::prompt::VideoRef> {
    let Ok(videos) = crate::paths::safe_join(folder, "videos") else { return Vec::new() };
    let mut found: Vec<crate::agents::prompt::VideoRef> = std::fs::read_dir(videos)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .filter_map(|e| job::read_meta(&e.path()))
        .filter(|meta| meta.notes_tab_id.as_deref() == Some(tab_id) && video_url::is_video_id(&meta.id))
        .map(|meta| crate::agents::prompt::VideoRef { id: meta.id, title: meta.title })
        .collect();
    found.sort_by(|a, b| a.id.cmp(&b.id));
    found
}

fn worker(core: Weak<Core>) {
    let mut guard = WorkerGuard { core: core.clone(), armed: true };
    loop {
        let Some(core) = core.upgrade() else { break };
        let Some(job) = core.next_job() else { break };
        tracing::info!(job = %job.id, video = %job.video.id, "video import started");
        core.run_job(&job);
        if let Ok(mut running) = core.video.running.lock() {
            *running = None;
        }
        core.remember_ended(job);
    }
    // A normal exit already cleared the flag under the queue lock (`next_job`); doing it again
    // here could undo the flag of a worker an enqueue has just started.
    guard.armed = false;
}

/// If the worker thread panics, frees the worker slot so the next import starts a new one.
struct WorkerGuard {
    core: Weak<Core>,
    armed: bool,
}

impl Drop for WorkerGuard {
    fn drop(&mut self) {
        if !self.armed {
            return;
        }
        tracing::error!("the video import worker stopped unexpectedly");
        if let Some(core) = self.core.upgrade() {
            let job = core.video.abandon_worker();
            if let Some(job) = job {
                core.progress(&job, None, "failed", "The import stopped unexpectedly");
                core.remember_ended(job);
            }
        }
    }
}

/// "Keep context" off (06 §3.5): after the notes, drop the raw captions and every frame the notes
/// tab does not use. `context.md`, `transcript.md` and `meta.json` stay.
fn trim_context(dir: &Path, folder: &Path, id: &str, tab_id: &str) {
    // Frames are dropped when the notes do not use them, so unreadable notes mean no trimming:
    // reading them as empty would delete every frame.
    let notes = crate::workspace::manifest::read(folder)
        .map_err(|e| e.to_string())
        .and_then(|m| m.tabs.into_iter().find(|t| t.id == tab_id).ok_or_else(|| "the notes tab is gone".to_string()))
        .and_then(|tab| std::fs::read_to_string(folder.join(&tab.file)).map_err(|e| e.to_string()));
    let notes = match notes {
        Ok(notes) => notes,
        Err(reason) => {
            tracing::warn!(%reason, video = id, "the notes could not be read; keeping the video context");
            return;
        }
    };
    let _ = std::fs::remove_file(dir.join("transcript.vtt"));
    let Some(frames) = job::read_frames(dir) else { return };
    let (kept, dropped): (Vec<_>, Vec<_>) =
        frames.into_iter().partition(|f| notes.contains(&format!("videos/{id}/{}", f.file)));
    for frame in &dropped {
        let _ = std::fs::remove_file(dir.join(&frame.file));
    }
    if let Ok(bytes) = serde_json::to_vec_pretty(&kept) {
        let _ = crate::workspace::atomic::write_atomic(&dir.join("frames.json"), &bytes);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_notes_prompt_names_the_folder_tab_and_agent() {
        let prompt = notes_prompt(
            "dQw4w9WgXcQ",
            "Video: Entropy",
            "Entropy",
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            24,
            AgentId::Codex,
        );
        assert!(prompt
            .starts_with("Write study notes for the video in videos/dQw4w9WgXcQ/ onto the tab \"Video: Entropy\"."));
        assert!(prompt.contains("notes by Codex"));
        assert!(prompt.contains("[mm:ss](https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=<sec>s)"));
    }

    #[test]
    fn video_context_finds_a_video_by_id_or_title_and_reports_a_missing_file() {
        let dir = tempfile::tempdir().unwrap();
        let video = dir.path().join("videos/dQw4w9WgXcQ");
        std::fs::create_dir_all(&video).unwrap();
        let meta = json!({"version":1,"id":"dQw4w9WgXcQ","url":"u","title":"Entropy explained","channel":"",
            "durationSec":60.0,"chapters":[],"transcriptSource":null,"language":"en","frames":0,"importedAt":"t","notesTabId":null});
        std::fs::write(video.join("meta.json"), meta.to_string()).unwrap();
        assert_eq!(Core::video_context(dir.path(), "dQw4w9WgXcQ").unwrap_err().message, MSG_CONTEXT_GONE);
        std::fs::write(video.join("context.md"), "é".repeat(CONTEXT_BYTES)).unwrap();
        let found = Core::video_context(dir.path(), "entropy EXPLAINED").unwrap();
        assert_eq!(found["path"], "videos/dQw4w9WgXcQ/context.md");
        assert_eq!(found["truncated"], true);
        assert!(found["context"].as_str().unwrap().len() <= CONTEXT_BYTES);
        assert!(Core::video_context(dir.path(), "Video: Entropy explained").is_ok());
        assert!(Core::video_context(dir.path(), "../etc").is_err());
    }

    #[test]
    fn a_tab_knows_the_videos_whose_notes_it_holds() {
        let dir = tempfile::tempdir().unwrap();
        for (id, tab) in [("dQw4w9WgXcQ", "t_1"), ("aaaaaaaaaaa", "t_2")] {
            std::fs::create_dir_all(dir.path().join("videos").join(id)).unwrap();
            let meta = json!({"version":1,"id":id,"url":"u","title":"Entropy","channel":"","durationSec":60.0,
                "chapters":[],"transcriptSource":null,"language":"en","frames":0,"importedAt":"t","notesTabId":tab});
            std::fs::write(dir.path().join("videos").join(id).join("meta.json"), meta.to_string()).unwrap();
        }
        let found = videos_of_tab(dir.path(), "t_1");
        assert_eq!(found, [crate::agents::prompt::VideoRef { id: "dQw4w9WgXcQ".into(), title: "Entropy".into() }]);
        assert!(videos_of_tab(dir.path(), "t_9").is_empty());
    }

    #[test]
    fn trimming_keeps_frames_the_notes_use() {
        let root = tempfile::tempdir().unwrap();
        let (folder, manifest) = crate::workspace::create(root.path(), "Trim").unwrap();
        let tab = &manifest.tabs[0];
        let dir = folder.join("videos/dQw4w9WgXcQ");
        std::fs::create_dir_all(dir.join("frames")).unwrap();
        let frames = json!([{"time":1.0,"file":"frames/00-00-01.jpg"},{"time":9.0,"file":"frames/00-00-09.jpg"}]);
        std::fs::write(dir.join("frames.json"), frames.to_string()).unwrap();
        for name in ["frames/00-00-01.jpg", "frames/00-00-09.jpg", "transcript.vtt", "context.md"] {
            std::fs::write(dir.join(name), b"x").unwrap();
        }
        std::fs::write(folder.join(&tab.file), r#"{"src":"asset://videos/dQw4w9WgXcQ/frames/00-00-09.jpg"}"#).unwrap();
        trim_context(&dir, &folder, "dQw4w9WgXcQ", &tab.id);
        assert!(!dir.join("frames/00-00-01.jpg").exists() && dir.join("frames/00-00-09.jpg").exists());
        assert!(!dir.join("transcript.vtt").exists() && dir.join("context.md").exists());
        assert_eq!(job::read_frames(&dir).unwrap().len(), 1);
    }

    #[test]
    fn unreadable_notes_leave_the_context_untouched() {
        let root = tempfile::tempdir().unwrap();
        let (folder, manifest) = crate::workspace::create(root.path(), "Trim").unwrap();
        let tab = &manifest.tabs[0];
        let dir = folder.join("videos/dQw4w9WgXcQ");
        std::fs::create_dir_all(dir.join("frames")).unwrap();
        let frames = json!([{"time":1.0,"file":"frames/00-00-01.jpg"}]);
        std::fs::write(dir.join("frames.json"), frames.to_string()).unwrap();
        for name in ["frames/00-00-01.jpg", "transcript.vtt"] {
            std::fs::write(dir.join(name), b"x").unwrap();
        }
        // The notes tab file is missing.
        std::fs::remove_file(folder.join(&tab.file)).unwrap();
        trim_context(&dir, &folder, "dQw4w9WgXcQ", &tab.id);
        assert!(dir.join("frames/00-00-01.jpg").exists() && dir.join("transcript.vtt").exists());
        // The tab is not in the manifest.
        std::fs::write(folder.join(&tab.file), "{}").unwrap();
        trim_context(&dir, &folder, "dQw4w9WgXcQ", "t_missing");
        assert!(dir.join("frames/00-00-01.jpg").exists() && dir.join("transcript.vtt").exists());
    }

    #[test]
    fn a_dead_worker_frees_its_slot_and_job() {
        let support = tempfile::tempdir().unwrap();
        let jobs = VideoJobs::new(support.path());
        let job = Job {
            id: "j1".into(),
            workspace_id: "w".into(),
            folder: PathBuf::new(),
            video: video_url::parse("https://www.youtube.com/watch?v=dQw4w9WgXcQ").unwrap(),
            write_notes: false,
            keep_context: true,
            agent: AgentId::Claude,
            cancel: Arc::new(Cancel::default()),
        };
        jobs.worker.store(true, Ordering::SeqCst);
        *jobs.running.lock().unwrap() = Some(job);
        let abandoned = jobs.abandon_worker().expect("the running job is returned");
        assert_eq!(abandoned.id, "j1");
        assert!(!jobs.worker.load(Ordering::SeqCst) && jobs.running.lock().unwrap().is_none());
    }
}
