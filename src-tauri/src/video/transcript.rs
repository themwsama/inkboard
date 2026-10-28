//! Steps 2b and 3 (06 §1): whisper JSON to VTT, and VTT to `transcript.md` with `[hh:mm:ss] text`
//! lines. Automatic captions repeat each line as it scrolls ("rolling duplicates"); those are merged,
//! and fragments are joined into sentences.
use serde::Deserialize;

/// One timed piece of text.
#[derive(Debug, Clone, PartialEq)]
pub struct Line {
    pub start: f64,
    pub text: String,
}

/// A sentence longer than this is cut, so one line never holds minutes of unpunctuated speech.
const MAX_SENTENCE_CHARS: usize = 240;

/// `hh:mm:ss` for a time in seconds.
pub fn clock(seconds: f64) -> String {
    let total = seconds.max(0.0) as u64;
    format!("{:02}:{:02}:{:02}", total / 3600, (total / 60) % 60, total % 60)
}

/// Seconds from a VTT timestamp: `hh:mm:ss.mmm` or `mm:ss.mmm`.
fn timestamp(raw: &str) -> Option<f64> {
    let parts: Vec<&str> = raw.trim().split(':').collect();
    let (h, m, s) = match parts.as_slice() {
        [h, m, s] => (h.parse::<f64>().ok()?, m.parse::<f64>().ok()?, s.parse::<f64>().ok()?),
        [m, s] => (0.0, m.parse::<f64>().ok()?, s.parse::<f64>().ok()?),
        _ => return None,
    };
    Some(h * 3600.0 + m * 60.0 + s)
}

/// Text with inline timing and style tags removed and the common entities decoded.
fn plain(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut in_tag = false;
    for c in raw.chars() {
        match c {
            '<' => in_tag = true,
            '>' if in_tag => in_tag = false,
            _ if !in_tag => out.push(c),
            _ => {}
        }
    }
    let decoded = out
        .replace("&nbsp;", " ")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&amp;", "&");
    decoded.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The cues of a WebVTT file, each text line once, in order. Rolling duplicates are dropped.
pub fn parse_vtt(vtt: &str) -> Vec<Line> {
    let mut lines: Vec<Line> = Vec::new();
    let mut recent: Vec<String> = Vec::new();
    let mut start: Option<f64> = None;
    for raw in vtt.lines() {
        if let Some((from, _)) = raw.split_once("-->") {
            start = timestamp(from);
            continue;
        }
        let Some(at) = start else { continue };
        if raw.trim().is_empty() {
            start = None;
            continue;
        }
        let text = plain(raw);
        if text.is_empty() || recent.contains(&text) {
            continue;
        }
        // A rolling cue repeats the last line or two; remember a few to skip them.
        recent.push(text.clone());
        if recent.len() > 3 {
            recent.remove(0);
        }
        lines.push(Line { start: at, text });
    }
    lines
}

/// Fragments joined into sentences, each stamped with the time its first fragment starts.
pub fn sentences(lines: &[Line]) -> Vec<Line> {
    let mut out: Vec<Line> = Vec::new();
    let mut current: Option<Line> = None;
    for line in lines {
        let joined = match current.take() {
            Some(mut open) => {
                open.text.push(' ');
                open.text.push_str(&line.text);
                open
            }
            None => line.clone(),
        };
        let ends = joined.text.ends_with(['.', '?', '!', '…']) || joined.text.ends_with(".\"");
        if ends || joined.text.chars().count() >= MAX_SENTENCE_CHARS {
            out.push(joined);
        } else {
            current = Some(joined);
        }
    }
    out.extend(current);
    out
}

/// `transcript.md`: one `[hh:mm:ss] text` line per sentence.
pub fn transcript_md(vtt: &str) -> String {
    sentences(&parse_vtt(vtt)).iter().map(|line| format!("[{}] {}\n", clock(line.start), line.text)).collect()
}

#[derive(Deserialize)]
struct WhisperOutput {
    transcription: Vec<WhisperSegment>,
}

#[derive(Deserialize)]
struct WhisperSegment {
    offsets: WhisperOffsets,
    text: String,
}

#[derive(Deserialize)]
struct WhisperOffsets {
    from: u64,
    to: u64,
}

fn vtt_time(ms: u64) -> String {
    format!("{:02}:{:02}:{:02}.{:03}", ms / 3_600_000, (ms / 60_000) % 60, (ms / 1000) % 60, ms % 1000)
}

/// whisper-cli's `-oj` output as WebVTT, from `transcription[].offsets` (ms) and `text` (06 §1 2b).
pub fn whisper_to_vtt(json: &str) -> Option<String> {
    let output: WhisperOutput = serde_json::from_str(json).ok()?;
    let mut vtt = String::from("WEBVTT\n\n");
    for segment in output.transcription {
        let text = segment.text.trim();
        if text.is_empty() {
            continue;
        }
        vtt.push_str(&format!("{} --> {}\n{}\n\n", vtt_time(segment.offsets.from), vtt_time(segment.offsets.to), text));
    }
    Some(vtt)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The shape of YouTube's automatic captions: each cue repeats the line before it.
    const ROLLING: &str = "WEBVTT\nKind: captions\nLanguage: en\n\n\
00:00:00.000 --> 00:00:02.000 align:start position:0%\n\
today<00:00:00.480><c> we're</c><00:00:00.800><c> talking</c>\n\n\
00:00:02.000 --> 00:00:02.010 align:start position:0%\n\
today we're talking\n \n\n\
00:00:02.010 --> 00:00:04.000 align:start position:0%\n\
today we're talking\nabout<00:00:02.500><c> entropy.</c>\n\n\
00:00:04.000 --> 00:00:06.000 align:start position:0%\n\
about entropy.\nIt&#39;s &amp; that&gt;\n\n\
00:01:04.000 --> 00:01:06.000\n\
heat flows from hot to cold?\n";

    #[test]
    fn rolling_duplicates_merge_and_fragments_join_into_sentences() {
        let lines = parse_vtt(ROLLING);
        let texts: Vec<&str> = lines.iter().map(|l| l.text.as_str()).collect();
        assert_eq!(texts, ["today we're talking", "about entropy.", "It's & that>", "heat flows from hot to cold?"]);
        assert_eq!(
            transcript_md(ROLLING),
            "[00:00:00] today we're talking about entropy.\n[00:00:04] It's & that> heat flows from hot to cold?\n"
        );
    }

    #[test]
    fn a_long_unpunctuated_stretch_is_cut() {
        let words: Vec<Line> = (0..100).map(|i| Line { start: i as f64, text: "word word".into() }).collect();
        let joined = sentences(&words);
        assert!(joined.len() > 1);
        assert!(joined.iter().all(|l| l.text.chars().count() <= MAX_SENTENCE_CHARS + 10));
    }

    #[test]
    fn whisper_json_becomes_vtt_with_trimmed_text() {
        let json = r#"{"transcription":[{"offsets":{"from":0,"to":2500},"text":" Hello there."},
            {"offsets":{"from":3_600_000,"to":3_601_000},"text":"  "},
            {"offsets":{"from":3_661_005,"to":3_662_000},"text":" Later."}]}"#
            .replace('_', "");
        let vtt = whisper_to_vtt(&json).unwrap();
        assert_eq!(
            vtt,
            "WEBVTT\n\n00:00:00.000 --> 00:00:02.500\nHello there.\n\n01:01:01.005 --> 01:01:02.000\nLater.\n\n"
        );
        assert_eq!(transcript_md(&vtt), "[00:00:00] Hello there.\n[01:01:01] Later.\n");
        assert!(whisper_to_vtt("not json").is_none());
    }

    #[test]
    fn clock_and_timestamps() {
        assert_eq!(clock(3725.9), "01:02:05");
        assert_eq!(timestamp("01:02.500"), Some(62.5));
        assert_eq!(timestamp("x"), None);
    }
}
