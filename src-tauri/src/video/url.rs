//! Step 0 (06 §1): accept a YouTube link, extract its 11-character id, and rebuild a canonical URL
//! so nothing the user pasted reaches yt-dlp except the id.
use url::{Host, Url};

use crate::error::{AppError, AppResult};

/// Shown under the URL field for anything that is not a YouTube video link (06 §5).
pub const NOT_YOUTUBE: &str = "Paste a YouTube link";

const HOSTS: [&str; 5] = ["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be"];
const NOCOOKIE: [&str; 2] = ["youtube-nocookie.com", "www.youtube-nocookie.com"];
/// Path prefixes that carry the id as their next segment.
const ID_PATHS: [&str; 4] = ["shorts", "embed", "live", "v"];

/// A parsed video: its id and the only URL Inkboard ever passes to yt-dlp.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VideoUrl {
    pub id: String,
    pub canonical: String,
}

pub fn is_video_id(id: &str) -> bool {
    id.len() == 11 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

pub fn parse(raw: &str) -> AppResult<VideoUrl> {
    let invalid = || AppError::invalid(NOT_YOUTUBE);
    let trimmed = raw.trim();
    if trimmed.len() > 2048 {
        return Err(invalid());
    }
    let with_scheme = if trimmed.contains("://") { trimmed.to_string() } else { format!("https://{trimmed}") };
    let url = Url::parse(&with_scheme).map_err(|_| invalid())?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
    {
        return Err(invalid());
    }
    let Some(Host::Domain(host)) = url.host() else { return Err(invalid()) };
    let host = host.to_ascii_lowercase();
    let segments: Vec<&str> = url.path_segments().map(|s| s.filter(|p| !p.is_empty()).collect()).unwrap_or_default();
    let id = if host == "youtu.be" {
        segments.first().map(|s| s.to_string())
    } else if HOSTS.contains(&host.as_str()) || NOCOOKIE.contains(&host.as_str()) {
        match segments.as_slice() {
            ["watch"] if !NOCOOKIE.contains(&host.as_str()) => {
                url.query_pairs().find(|(k, _)| k == "v").map(|(_, v)| v.into_owned())
            }
            [prefix, id, ..] if ID_PATHS.contains(prefix) => Some(id.to_string()),
            _ => None,
        }
    } else {
        None
    };
    let id = id.filter(|id| is_video_id(id)).ok_or_else(invalid)?;
    Ok(VideoUrl { canonical: format!("https://www.youtube.com/watch?v={id}"), id })
}

#[cfg(test)]
mod tests {
    use super::*;
    use rstest::rstest;

    #[rstest]
    #[case("https://www.youtube.com/watch?v=dQw4w9WgXcQ")]
    #[case("https://youtube.com/watch?feature=share&v=dQw4w9WgXcQ&t=42s")]
    #[case("http://m.youtube.com/watch?v=dQw4w9WgXcQ")]
    #[case("https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=RD1")]
    #[case("https://youtu.be/dQw4w9WgXcQ?si=abc")]
    #[case("youtu.be/dQw4w9WgXcQ")]
    #[case("www.youtube.com/shorts/dQw4w9WgXcQ")]
    #[case("https://www.youtube.com/embed/dQw4w9WgXcQ?start=3")]
    #[case("https://www.youtube.com/live/dQw4w9WgXcQ")]
    #[case("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ")]
    #[case("  https://WWW.YOUTUBE.COM/watch?v=dQw4w9WgXcQ  ")]
    fn accepts_video_links(#[case] raw: &str) {
        let parsed = parse(raw).unwrap();
        assert_eq!(parsed.id, "dQw4w9WgXcQ");
        assert_eq!(parsed.canonical, "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    }

    #[rstest]
    #[case("")]
    #[case("not a url")]
    #[case("https://vimeo.com/123456789")]
    #[case("https://evil.com/watch?v=dQw4w9WgXcQ")]
    #[case("https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ")]
    #[case("https://youtube.com@evil.com/watch?v=dQw4w9WgXcQ")]
    #[case("https://user:pw@youtube.com/watch?v=dQw4w9WgXcQ")]
    #[case("https://youtube.com:8080/watch?v=dQw4w9WgXcQ")]
    #[case("ftp://youtube.com/watch?v=dQw4w9WgXcQ")]
    #[case("javascript:alert(1)//youtube.com/watch?v=dQw4w9WgXcQ")]
    #[case("file:///etc/passwd")]
    #[case("https://youtube.com/watch?v=short")]
    #[case("https://youtube.com/watch?v=dQw4w9WgXcQ1")]
    #[case("https://youtube.com/watch?v=dQw4w9W%20cQ")]
    #[case("https://youtube.com/playlist?list=PL123")]
    #[case("https://youtube.com/@channel")]
    #[case("https://youtu.be/")]
    #[case("https://www.youtube-nocookie.com/watch?v=dQw4w9WgXcQ")]
    #[case("https://127.0.0.1/watch?v=dQw4w9WgXcQ")]
    fn rejects_everything_else(#[case] raw: &str) {
        assert_eq!(parse(raw).unwrap_err().message, NOT_YOUTUBE);
    }

    #[test]
    fn a_dashed_id_is_kept_whole() {
        assert_eq!(parse("https://youtu.be/-_aZ09xY-_1").unwrap().id, "-_aZ09xY-_1");
        assert!(!is_video_id("--option=x1"));
    }
}
