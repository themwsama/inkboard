import { describe, expect, test } from 'vitest'
import type { ChatDeltaEvent, ChatMessage } from '../ipc/types'
import {
  applyDelta,
  EMPTY_CONVERSATION,
  isSendKey,
  localMessage,
  selectionLabel,
  startReply,
  isDraftPrompt,
  suggestions,
  systemEntry,
  withEntry,
  withHistory,
} from './chatModel'

const base = { runId: 'r1', workspaceId: 'w1', agent: 'claude' } as const
const reply: ChatMessage = { id: 'm2', role: 'assistant', text: 'Hi there', activity: ['read tabs/a.md'], at: 'now' }

describe('streaming a reply', () => {
  test('text and tool deltas build the pending reply, then done adds the saved message', () => {
    const deltas: ChatDeltaEvent[] = [
      { ...base, kind: 'text', text: 'Hi ' },
      { ...base, kind: 'tool', line: 'read tabs/a.md' },
      { ...base, kind: 'text', text: 'there' },
    ]
    const streaming = deltas.reduce(applyDelta, startReply(EMPTY_CONVERSATION, 'r1'))
    expect(streaming.pending).toEqual({ runId: 'r1', text: 'Hi there', activity: ['read tabs/a.md'] })
    const done = applyDelta(streaming, { ...base, kind: 'done', message: reply })
    expect(done.pending).toBeNull()
    expect(done.entries).toEqual([{ kind: 'message', message: reply }])
  })

  test('an error ends the run with its message', () => {
    const failed = { ...reply, text: '', error: 'Codex isn’t logged in.' }
    const delta = { ...base, kind: 'error' as const, message: failed, detail: 'stderr tail' }
    const next = applyDelta(startReply(EMPTY_CONVERSATION, 'r1'), delta)
    expect(next.pending).toBeNull()
    expect(next.entries).toEqual([{ kind: 'message', message: failed, detail: 'stderr tail' }])
    const bare = applyDelta(startReply(EMPTY_CONVERSATION, 'r1'), { ...delta, detail: null })
    expect(bare.entries).toEqual([{ kind: 'message', message: failed }])
  })

  test('events of another run, or with no run, change nothing', () => {
    const streaming = startReply(EMPTY_CONVERSATION, 'r2')
    expect(applyDelta(streaming, { ...base, kind: 'text', text: 'x' })).toBe(streaming)
    expect(applyDelta(EMPTY_CONVERSATION, { ...base, kind: 'text', text: 'x' })).toBe(EMPTY_CONVERSATION)
  })
})

describe('entries', () => {
  test('history goes before lines shown while it loaded', () => {
    const note = systemEntry('Switched to Codex. Same inkboard, separate conversation.')
    const loaded = withHistory(withEntry(EMPTY_CONVERSATION, note), [reply])
    expect(loaded.loaded).toBe(true)
    expect(loaded.entries.map((e) => e.kind)).toEqual(['message', 'system'])
  })

  test('local messages get unique ids', () => {
    const a = localMessage('user', 'hi')
    const b = localMessage('assistant', '', 'oops')
    expect(a.id).not.toBe(b.id)
    expect(b.error).toBe('oops')
  })
})

describe('suggestions', () => {
  test('with the canvas tools, drawing prompts', () => {
    expect(suggestions(true, true)).toEqual(['Explain this', 'Make a diagram from this'])
    expect(suggestions(false, true)).toEqual(['Make a mind map of my notes', 'Turn this tab into a study sheet'])
  })

  test('without them, no prompt asks to draw', () => {
    expect(suggestions(true, false)).toEqual(['Explain this', 'Summarize this'])
    expect(suggestions(false, false)).toEqual(['Summarize this tab', 'Quiz me on this tab'])
  })

  test('on a video notes tab, prompts about the video; the open-ended one is a draft', () => {
    expect(suggestions(false, true, true)).toEqual(['Summarize the video', 'What did the video say about …'])
    expect(suggestions(true, false, true)).toEqual(['Explain this', 'Summarize this'])
    expect(isDraftPrompt('What did the video say about …')).toBe(true)
    expect(isDraftPrompt('Summarize the video')).toBe(false)
  })
})

describe('selectionLabel', () => {
  test.each([
    [[], null],
    [['sheet'], '1 sheet'],
    [['sheet', 'sheet'], '2 sheets'],
    [['geo', 'geo', 'geo'], '3 shapes'],
    [['text'], '1 text box'],
    [['sheet', 'geo'], '2 items'],
    [['unknown'], '1 item'],
  ])('%j → %s', (kinds, label) => {
    expect(selectionLabel(kinds)).toBe(label)
  })
})

test('Enter sends, Shift+Enter and IME composition do not', () => {
  expect(isSendKey({ key: 'Enter', shiftKey: false })).toBe(true)
  expect(isSendKey({ key: 'Enter', shiftKey: true })).toBe(false)
  expect(isSendKey({ key: 'Enter', shiftKey: false, isComposing: true })).toBe(false)
  expect(isSendKey({ key: 'a', shiftKey: false })).toBe(false)
})
