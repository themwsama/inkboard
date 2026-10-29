import { describe, expect, test } from 'vitest'
import { youtubeId } from './youtubeUrl'

// The accept and reject tables of src-tauri/src/video/url.rs.
describe('youtubeId', () => {
  test.each([
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://youtube.com/watch?feature=share&v=dQw4w9WgXcQ&t=42s',
    'http://m.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=RD1',
    'https://youtu.be/dQw4w9WgXcQ?si=abc',
    'youtu.be/dQw4w9WgXcQ',
    'www.youtube.com/shorts/dQw4w9WgXcQ',
    'https://www.youtube.com/embed/dQw4w9WgXcQ?start=3',
    'https://www.youtube.com/live/dQw4w9WgXcQ',
    'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    '  https://WWW.YOUTUBE.COM/watch?v=dQw4w9WgXcQ  ',
  ])('accepts %s', (url) => expect(youtubeId(url)).toBe('dQw4w9WgXcQ'))

  test.each([
    '',
    'not a url',
    'https://vimeo.com/123456789',
    'https://evil.com/watch?v=dQw4w9WgXcQ',
    'https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ',
    'https://youtube.com@evil.com/watch?v=dQw4w9WgXcQ',
    'https://user:pw@youtube.com/watch?v=dQw4w9WgXcQ',
    'https://youtube.com:8080/watch?v=dQw4w9WgXcQ',
    'ftp://youtube.com/watch?v=dQw4w9WgXcQ',
    'javascript:alert(1)//youtube.com/watch?v=dQw4w9WgXcQ',
    'file:///etc/passwd',
    'https://youtube.com/watch?v=short',
    'https://youtube.com/watch?v=dQw4w9WgXcQ1',
    'https://youtube.com/playlist?list=PL123',
    'https://youtube.com/@channel',
    'https://youtu.be/',
    'https://www.youtube-nocookie.com/watch?v=dQw4w9WgXcQ',
    'x'.repeat(3000),
  ])('rejects %s', (url) => expect(youtubeId(url)).toBeNull())
})
