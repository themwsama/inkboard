import { afterEach, expect, test, vi } from 'vitest'
import { sheetEditor } from '../test/tiptap'

vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn() }))
const { openExternal, openLinkAt, safeLinkUrl } = await import('./links')

afterEach(() => vi.restoreAllMocks())

test('accepts web and mail links and adds https to bare hosts', () => {
  expect(safeLinkUrl('https://example.com/a')).toBe('https://example.com/a')
  expect(safeLinkUrl('example.com')).toBe('https://example.com/')
  expect(safeLinkUrl('mailto:me@example.com')).toBe('mailto:me@example.com')
})

test('refuses other schemes and junk', () => {
  for (const raw of ['javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,x', 'http://']) {
    expect(safeLinkUrl(raw), raw).toBeNull()
  }
})

test('openExternal opens only safe links, without an opener', () => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null)
  openExternal('javascript:alert(1)')
  expect(open).not.toHaveBeenCalled()
  openExternal('example.com')
  expect(open).toHaveBeenCalledWith('https://example.com/', '_blank', 'noopener,noreferrer')
})

test('⌘-click on a link opens it; a plain click does not', () => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null)
  const editor = sheetEditor('<p><a href="https://example.com/">site</a> and text</p>')
  const { view } = editor
  expect(openLinkAt(view, 2, new MouseEvent('click'))).toBe(false)
  expect(openLinkAt(view, 2, new MouseEvent('click', { metaKey: true }))).toBe(true)
  expect(open).toHaveBeenCalledWith('https://example.com/', '_blank', 'noopener,noreferrer')
  expect(openLinkAt(view, 9, new MouseEvent('click', { metaKey: true }))).toBe(false)
  editor.destroy()
})
