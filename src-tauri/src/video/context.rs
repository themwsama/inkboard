//! `meta.json`, `frames.json` and `context.md` (03 §7): what the import keeps for agents.
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::transcript::clock;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Chapter {
    pub start: f64,
    pub title: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Meta {
    pub version: u32,
    pub id: String,
    pub url: String,
    pub title: String,
    pub channel: String,
    pub duration_sec: f64,
    pub chapters: Vec<Chapter>,
    /// `captions`, `auto-captions` or `whisper`, once the transcript exists.
    pub transcript_source: Option<String>,
    pub language: String,
    pub frames: usize,
    pub imported_at: String,
    pub notes_tab_id: Option<String>,
    /// Whether yt-dlp listed uploaded or automatic English captions.
    #[serde(default)]
    pub has_captions: bool,
}

/// Longest title kept; a tab is named `Video: <title>`.
const TITLE_CHARS: usize = 120;

fn text(value: &Value, key: &str) -> String {
    value[key].as_str().unwrap_or("").trim().to_string()
}

fn has_english(tracks: &Value) -> bool {
    tracks.as_object().is_some_and(|map| map.keys().any(|k| k == "en" || k.starts_with("en-")))
}

impl Meta {
    /// Built from `yt-dlp --dump-single-json`. The id and URL come from Inkboard, not from the dump.
    pub fn from_dump(dump: &Value, id: &str, url: &str, imported_at: &str) -> Option<Meta> {
        let duration = dump["duration"].as_f64().filter(|d| d.is_finite() && *d > 0.0)?;
        let mut title: String =
            text(dump, "title").chars().filter(|c| *c != '/' && *c != ':' && !c.is_control()).collect();
        title = title.split_whitespace().collect::<Vec<_>>().join(" ");
        if title.is_empty() {
            title = id.to_string();
        }
        let channel = Some(text(dump, "channel")).filter(|c| !c.is_empty()).unwrap_or_else(|| text(dump, "uploader"));
        let chapters = dump["chapters"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|c| Some(Chapter { start: c["start_time"].as_f64()?, title: text(c, "title") }))
            .collect();
        Some(Meta {
            version: 1,
            id: id.to_string(),
            url: url.to_string(),
            title: title.trim().chars().take(TITLE_CHARS).collect(),
            channel,
            duration_sec: duration,
            chapters,
            transcript_source: None,
            language: "en".into(),
            frames: 0,
            imported_at: imported_at.to_string(),
            notes_tab_id: None,
            has_captions: has_english(&dump["subtitles"]) || has_english(&dump["automatic_captions"]),
        })
    }

    pub fn minutes(&self) -> u64 {
        (self.duration_sec / 60.0).round().max(1.0) as u64
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Frame {
    pub time: f64,
    pub file: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

/// `mm:ss`, or `h:mm:ss` past the hour, for the Source line.
fn length(seconds: f64) -> String {
    let total = seconds.max(0.0).round() as u64;
    if total >= 3600 {
        format!("{}:{:02}:{:02}", total / 3600, (total / 60) % 60, total % 60)
    } else {
        format!("{:02}:{:02}", total / 60, total % 60)
    }
}

/// `context.md`, the one file agents read about a video (03 §7).
pub fn render(meta: &Meta, frames: &[Frame], transcript_md: &str) -> String {
    let mut out = format!("# {}\nSource: {} · {}", meta.title, meta.url, length(meta.duration_sec));
    if !meta.channel.is_empty() {
        out.push_str(&format!(" · channel {}", meta.channel));
    }
    out.push_str("\n\n## Chapters\n");
    for chapter in &meta.chapters {
        out.push_str(&format!("- {} {}\n", length(chapter.start), chapter.title));
    }
    out.push_str("\n## Frames\n");
    for frame in frames {
        let note = frame.description.as_deref().unwrap_or("(description added by agent when notes are written)");
        out.push_str(&format!("- {} {} — {}\n", clock(frame.time), frame.file, note));
    }
    out.push_str("\n## Transcript\n");
    out.push_str(transcript_md);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn dump() -> Value {
        json!({
            "id": "ignored", "title": "Entropy: explained / again", "channel": "Physics Channel", "duration": 1440.4,
            "chapters": [{"start_time": 0.0, "title": "Intro"}, {"start_time": 135.0, "title": "Microstates"}],
            "subtitles": {}, "automatic_captions": {"en-orig": [], "fr": []}
        })
    }

    #[test]
    fn meta_comes_from_the_dump_with_inkboards_own_id_and_url() {
        let meta = Meta::from_dump(
            &dump(),
            "dQw4w9WgXcQ",
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            "2026-10-21T10:00:00Z",
        )
        .unwrap();
        assert_eq!(meta.id, "dQw4w9WgXcQ");
        assert_eq!(meta.title, "Entropy explained again");
        assert_eq!(meta.chapters.len(), 2);
        assert!(meta.has_captions);
        assert_eq!(meta.minutes(), 24);
        let saved = serde_json::to_value(&meta).unwrap();
        assert_eq!(saved["durationSec"], 1440.4);
        assert_eq!(saved["notesTabId"], Value::Null);
        assert!(Meta::from_dump(&json!({"title": "No length"}), "dQw4w9WgXcQ", "u", "t").is_none());
        let bare = Meta::from_dump(&json!({"duration": 5, "uploader": "Me"}), "dQw4w9WgXcQ", "u", "t").unwrap();
        assert_eq!((bare.title.as_str(), bare.channel.as_str(), bare.has_captions), ("dQw4w9WgXcQ", "Me", false));
    }

    #[test]
    fn context_md_follows_the_data_model() {
        let meta = Meta::from_dump(&dump(), "dQw4w9WgXcQ", "https://www.youtube.com/watch?v=dQw4w9WgXcQ", "t").unwrap();
        let frames = [
            Frame { time: 760.0, file: "frames/00-12-40.jpg".into(), description: None },
            Frame { time: 3.0, file: "frames/00-00-03.jpg".into(), description: Some("Title slide".into()) },
        ];
        let md = render(&meta, &frames, "[00:00:00] Today we're talking about entropy.\n");
        assert_eq!(
            md,
            "# Entropy explained again\nSource: https://www.youtube.com/watch?v=dQw4w9WgXcQ · 24:00 · channel Physics Channel\n\n\
## Chapters\n- 00:00 Intro\n- 02:15 Microstates\n\n\
## Frames\n- 00:12:40 frames/00-12-40.jpg — (description added by agent when notes are written)\n\
- 00:00:03 frames/00-00-03.jpg — Title slide\n\n\
## Transcript\n[00:00:00] Today we're talking about entropy.\n"
        );
        assert_eq!(length(3725.0), "1:02:05");
    }
}
