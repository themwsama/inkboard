import { expect, test } from 'vitest'
import { formatTime, parseTabHref, videoIdIn, videoIdOnTab, youtubeAt } from './citations'

test('a tab, and a tab with an item', () => {
  expect(parseTabHref('inkboard:tab/t_8c1d')).toEqual({ tabId: 't_8c1d', shapeId: null })
  expect(parseTabHref('inkboard:tab/t_8c1d#note_1')).toEqual({ tabId: 't_8c1d', shapeId: 'shape:note_1' })
  expect(parseTabHref('inkboard:tab/t_8c1d#shape:note_1')).toEqual({ tabId: 't_8c1d', shapeId: 'shape:note_1' })
})

test('anything else is not a tab citation', () => {
  for (const href of ['inkboard:tab/', 'inkboard:other/x', 'inkboard:tab/a b', 'inkboard:tab/a#', 'https://x.dev']) {
    expect(parseTabHref(href)).toBeNull()
  }
})

test('times and YouTube addresses', () => {
  expect(formatTime(83)).toBe('1:23')
  expect(formatTime(3725)).toBe('1:02:05')
  expect(youtubeAt('capCapCap01', 83)).toBe('https://www.youtube.com/watch?v=capCapCap01&t=83s')
})

test('the video a text links', () => {
  expect(videoIdIn('see https://www.youtube.com/watch?v=capCapCap01&t=9s now')).toBe('capCapCap01')
  expect(videoIdIn('{"href":"https://youtu.be/capCapCap01"}')).toBe('capCapCap01')
  expect(videoIdIn('https://example.com/watch?v=capCapCap01')).toBeNull()
  expect(videoIdIn('nothing')).toBeNull()
})

test('the video a tab is about is the first YouTube link on its items', () => {
  const link = { props: { doc: { href: 'https://www.youtube.com/watch?v=capCapCap01&t=83s' } } }
  const editor = (shapes: unknown[]) => ({ getCurrentPageShapes: () => shapes }) as never
  expect(videoIdOnTab(editor([{ props: { w: 1 } }, link]))).toBe('capCapCap01')
  expect(videoIdOnTab(editor([{ props: { w: 1 } }]))).toBeNull()
})
