//! Step 6 (06 §2): pick keyframes from ffmpeg's per-frame scene scores. One pick per slot: the
//! sharpest scene change, or the slot's middle for a static talk, at least 8 s from the last pick.

/// One analysed frame: its time and `lavfi.scene_score`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Score {
    pub time: f64,
    pub score: f64,
}

pub const SLOT_SECONDS: f64 = 30.0;
pub const MIN_FRAMES: usize = 10;
pub const MAX_FRAMES: usize = 240;
/// A pick below this scene score is not a scene change; the slot's middle frame is used instead.
pub const SCENE_THRESHOLD: f64 = 0.12;
pub const MIN_GAP_SECONDS: f64 = 8.0;
/// Frames right after a slot starts are skipped: a cut edge is often half one scene, half the next.
const EDGE_SECONDS: f64 = 1.0;

/// How many frames a video of this length gets: one per 30 s, between 10 and 240.
pub fn frame_count(duration: f64) -> usize {
    ((duration / SLOT_SECONDS).ceil() as usize).clamp(MIN_FRAMES, MAX_FRAMES)
}

/// Scores from ffmpeg's `metadata=print:file=` output: a `pts_time:` line, then its
/// `lavfi.scene_score=` line.
pub fn parse_scores(text: &str) -> Vec<Score> {
    let mut scores = Vec::new();
    let mut time: Option<f64> = None;
    for line in text.lines() {
        if let Some(at) = line.split_whitespace().find_map(|part| part.strip_prefix("pts_time:")) {
            time = at.parse().ok();
        } else if let Some(value) = line.trim().strip_prefix("lavfi.scene_score=") {
            if let (Some(t), Ok(score)) = (time.take(), value.parse::<f64>()) {
                if t.is_finite() && score.is_finite() {
                    scores.push(Score { time: t, score });
                }
            }
        }
    }
    scores
}

/// The keyframe times for a video, in order (06 §2). Without scores (a broken analysis) each
/// slot falls back to its middle, so the frame count rule still holds.
pub fn pick(scores: &[Score], duration: f64) -> Vec<f64> {
    let count = frame_count(duration);
    let slot = duration / count as f64;
    let mut picks: Vec<f64> = Vec::with_capacity(count);
    for i in 0..count {
        let (start, end) = (i as f64 * slot, (i + 1) as f64 * slot);
        let middle = (start + end) / 2.0;
        let mut candidates: Vec<Score> =
            scores.iter().copied().filter(|s| s.time >= start + EDGE_SECONDS.min(slot / 4.0) && s.time < end).collect();
        let best = candidates.iter().map(|s| s.score).fold(f64::NEG_INFINITY, f64::max);
        if best >= SCENE_THRESHOLD {
            candidates.sort_by(|a, b| b.score.total_cmp(&a.score));
        } else {
            candidates.sort_by(|a, b| (a.time - middle).abs().total_cmp(&(b.time - middle).abs()));
        }
        if candidates.is_empty() {
            candidates.push(Score { time: middle, score: 0.0 });
        }
        let previous = picks.last().copied();
        let far_enough = |t: f64| previous.is_none_or(|p| t - p >= MIN_GAP_SECONDS);
        // The next-best frame that keeps the gap; a short slot that cannot keep it still gets a frame.
        let chosen = candidates.iter().find(|s| far_enough(s.time)).unwrap_or(&candidates[0]).time;
        // Frames are named by the second; two picks in one second would share a file.
        if previous.is_none_or(|p| chosen.floor() > p.floor()) {
            picks.push(chosen);
        } else if let Some(later) =
            candidates.iter().map(|s| s.time).find(|t| previous.is_none_or(|p| t.floor() > p.floor()))
        {
            picks.push(later);
        }
    }
    picks
}

/// The frame file for a time: `frames/HH-MM-SS.jpg`.
pub fn frame_name(seconds: f64) -> String {
    super::transcript::clock(seconds).replace(':', "-") + ".jpg"
}

/// Laplacian variance of an 8-bit grayscale image: low means blurry (06 §2 blur guard).
pub fn sharpness(gray: &[u8], width: usize, height: usize) -> f64 {
    if width < 3 || height < 3 || gray.len() < width * height {
        return 0.0;
    }
    let at = |x: usize, y: usize| gray[y * width + x] as f64;
    let mut values = Vec::with_capacity((width - 2) * (height - 2));
    for y in 1..height - 1 {
        for x in 1..width - 1 {
            values.push(at(x - 1, y) + at(x + 1, y) + at(x, y - 1) + at(x, y + 1) - 4.0 * at(x, y));
        }
    }
    let mean = values.iter().sum::<f64>() / values.len() as f64;
    values.iter().map(|v| (v - mean).powi(2)).sum::<f64>() / values.len() as f64
}

#[cfg(test)]
mod tests {
    use super::*;

    fn series(duration: f64, step: f64, score: impl Fn(f64) -> f64) -> Vec<Score> {
        (0..(duration / step) as usize).map(|i| i as f64 * step).map(|t| Score { time: t, score: score(t) }).collect()
    }

    #[test]
    fn the_count_rule_matches_the_table() {
        assert_eq!(frame_count(60.0), 10);
        assert_eq!(frame_count(5.0 * 60.0), 10);
        assert_eq!(frame_count(20.0 * 60.0), 40);
        assert_eq!(frame_count(3600.0), 120);
        assert_eq!(frame_count(5.0 * 3600.0), 240);
    }

    #[test]
    fn a_static_talk_still_gets_one_frame_per_slot_near_the_middle() {
        let picks = pick(&series(1200.0, 0.5, |_| 0.01), 1200.0);
        assert_eq!(picks.len(), 40);
        for (i, t) in picks.iter().enumerate() {
            assert!((t - (i as f64 * 30.0 + 15.0)).abs() <= 0.5, "slot {i} picked {t}");
        }
    }

    #[test]
    fn scene_changes_win_and_keep_an_8_second_gap() {
        // A strong change at 29.5 s (end of slot 0) and 31 s (start of slot 1): 31 is too close,
        // so slot 1 takes its next-best frame.
        let picks = pick(
            &series(600.0, 0.5, |t| match t {
                t if t == 29.5 => 0.9,
                t if t == 31.0 => 0.8,
                t if t == 50.0 => 0.5,
                _ => 0.0,
            }),
            600.0,
        );
        assert_eq!(picks[0], 29.5);
        assert_eq!(picks[1], 50.0);
        assert!(picks.windows(2).all(|w| w[1] - w[0] >= MIN_GAP_SECONDS));
    }

    #[test]
    fn a_short_video_keeps_ten_frames_with_distinct_names() {
        let picks = pick(&series(60.0, 0.04, |t| if (t * 25.0) as u64 % 37 == 0 { 0.4 } else { 0.0 }), 60.0);
        assert_eq!(picks.len(), 10);
        let names: std::collections::HashSet<String> = picks.iter().map(|t| frame_name(*t)).collect();
        assert_eq!(names.len(), 10);
        assert_eq!(pick(&[], 60.0).len(), 10, "no scores still samples every slot");
    }

    #[test]
    fn ffmpeg_metadata_output_parses() {
        let text = "frame:0    pts:0       pts_time:0\nlavfi.scene_score=0.000000\n\
                    frame:1    pts:512     pts_time:0.04\nlavfi.scene_score=0.231000\n\
                    frame:2    pts:1024    pts_time:nan\nlavfi.scene_score=0.5\n";
        assert_eq!(parse_scores(text), [Score { time: 0.0, score: 0.0 }, Score { time: 0.04, score: 0.231 }]);
        assert_eq!(frame_name(760.2), "00-12-40.jpg");
    }

    #[test]
    fn sharpness_separates_edges_from_flat_images() {
        let flat = vec![128u8; 16 * 16];
        let checker: Vec<u8> = (0..256).map(|i| if (i / 16 + i % 16) % 2 == 0 { 0 } else { 255 }).collect();
        assert_eq!(sharpness(&flat, 16, 16), 0.0);
        assert!(sharpness(&checker, 16, 16) > 60.0);
        assert_eq!(sharpness(&[1, 2], 1, 2), 0.0);
    }
}
