// The URL field's check (01 §11), the same rules as src-tauri/src/video/url.rs: the core checks again.
const HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'])
const NOCOOKIE = new Set(['youtube-nocookie.com', 'www.youtube-nocookie.com'])
const ID_PATHS = new Set(['shorts', 'embed', 'live', 'v'])
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/

export const NOT_YOUTUBE = 'Paste a YouTube link'

/** The video id of a YouTube link, or null. */
export function youtubeId(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > 2048) return null
  let url: URL
  try {
    url = new URL(trimmed.includes('://') ? trimmed : `https://${trimmed}`)
  } catch {
    return null
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) return null
  const host = url.hostname.toLowerCase()
  const parts = url.pathname.split('/').filter(Boolean)
  let id: string | null | undefined = null
  if (host === 'youtu.be') id = parts[0]
  else if (HOSTS.has(host) || NOCOOKIE.has(host)) {
    if (parts.length === 1 && parts[0] === 'watch' && !NOCOOKIE.has(host)) id = url.searchParams.get('v')
    else if (parts.length >= 2 && ID_PATHS.has(parts[0])) id = parts[1]
  }
  return id && VIDEO_ID.test(id) ? id : null
}
