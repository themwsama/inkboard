// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { useWorkspace } from '../state/workspaceStore'

const openTarget = vi.fn()
const openExternal = vi.fn()
vi.mock('../search/openTarget', () => ({ openTarget: (...a: unknown[]) => openTarget(...a) }))
vi.mock('../richtext/links', async (orig) => ({
  ...(await orig<typeof import('../richtext/links')>()),
  openExternal: (...a: unknown[]) => openExternal(...a),
}))

const { Markdown } = await import('./ChatMarkdown')
const VIDEO = 'https://www.youtube.com/watch?v=capCapCap01'

let root: Root
let host: HTMLElement
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function show(text: string, activeTitle = 'Notes') {
  useWorkspace.setState({
    activeTabId: 't_a',
    manifest: {
      tabs: [
        { id: 't_a', title: activeTitle },
        { id: 't_b', title: 'Lecture 2' },
      ],
    } as never,
  })
  act(() => root.render(<Markdown text={text} />))
}

beforeEach(() => {
  openTarget.mockReset()
  openExternal.mockReset()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

test('a tab citation is a named button that opens the tab and item', () => {
  show('See [the proof](inkboard:tab/t_b#note_1).')
  const button = host.querySelector('button')!
  expect(button.getAttribute('aria-label')).toBe('Open tab Lecture 2')
  expect(button.textContent).toBe('the proof')
  act(() => button.click())
  expect(openTarget).toHaveBeenCalledWith('t_b', 'shape:note_1')
  expect(host.querySelector('a')).toBeNull()
})

test('an unknown tab, or a malformed citation, stays plain text', () => {
  show('[Ghost](inkboard:tab/t_gone) and [Odd](inkboard:evil/t_b)')
  expect(host.querySelector('button, a')).toBeNull()
  expect(host.textContent).toBe('Ghost and Odd')
})

test('web links still open outside and other schemes stay text', () => {
  show('[web](https://x.dev) [js](javascript:alert(1))')
  act(() => host.querySelector('a')!.click())
  expect(openExternal).toHaveBeenCalledWith('https://x.dev/')
  expect(host.querySelectorAll('a')).toHaveLength(1)
})

test('a time plays the video the reply links', () => {
  show(`Key point at [1:23].\n\nSource ${VIDEO}`, 'Video: Entropy')
  const button = host.querySelector('button')!
  expect(button.getAttribute('aria-label')).toBe('Play at 1:23')
  act(() => button.click())
  expect(openExternal).toHaveBeenCalledWith(`${VIDEO}&t=83s`)
})

test('a time is plain text off a video tab unless the reply links a video', () => {
  show('It happens at [1:23].')
  expect(host.querySelector('button')).toBeNull()
  expect(host.textContent).toBe('It happens at [1:23].')
  show(`It happens at [1:02:05] in ${VIDEO}`)
  act(() => host.querySelector('button')!.click())
  expect(openExternal).toHaveBeenCalledWith(`${VIDEO}&t=3725s`)
})
