import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { CHAT_RUN_TIMEOUT_MIN, CHAT_STALL_MARGIN_MS } from '../app/constants'
import { events } from '../ipc/commands'
import type { FakeCore } from '../ipc/fake/fakeCore'
import { conversationKey } from './chatModel'
import { useChat } from './chatStore'

const fake = window.__inkboardFake as FakeCore
const ws = () => fake.workspaceByName('Welcome')!.manifest
const context = () => ({ tabId: ws().tabs[0].id, selection: [] })
const conversation = (agent: 'claude' | 'codex' = 'claude') =>
  useChat.getState().conversations[conversationKey(ws().id, agent)]

let unlisten: () => void = () => {}

beforeEach(async () => {
  vi.useFakeTimers()
  useChat.setState({ conversations: {}, runs: {}, statuses: {} })
  fake.agents.status.claude = { installed: true, loggedIn: true }
  unlisten = await events.listen('chat-delta', (d) => useChat.getState().apply(d))
})
afterEach(() => {
  unlisten()
  vi.useRealTimers()
})

describe('chat store', () => {
  test('a reply streams into the pending bubble, then lands as a saved message', async () => {
    await useChat.getState().open(ws().id, 'claude')
    const sending = useChat.getState().send(ws().id, 'claude', 'What is here?', context())
    expect(conversation().pending).toMatchObject({ runId: '' })
    await sending
    await vi.advanceTimersByTimeAsync(fake.agents.stepMs * 3)
    expect(conversation().pending?.activity).toEqual(['read tabs/getting-started.md'])
    expect(conversation().pending?.text).not.toBe('')
    await vi.runAllTimersAsync()
    const [user, reply] = conversation().entries
    expect(user).toMatchObject({ kind: 'message', message: { role: 'user', text: 'What is here?' } })
    expect(reply).toMatchObject({ kind: 'message', message: { role: 'assistant' } })
    expect(conversation().pending).toBeNull()
    expect(useChat.getState().runs).toEqual({})
  })

  test('a second send while a reply streams is ignored, and Stop ends it', async () => {
    await useChat.getState().send(ws().id, 'claude', 'FAKE_SLOW', context())
    await useChat.getState().send(ws().id, 'claude', 'again', context())
    expect(fake.agents.sent.at(-1)?.text).toBe('FAKE_SLOW')
    useChat.getState().stop(ws().id, 'claude')
    await vi.runAllTimersAsync()
    expect(conversation().pending).toBeNull()
    expect(conversation().entries.at(-1)).toMatchObject({ message: { stopped: true } })
  })

  test('Stop before the core names the run still stops it', async () => {
    const sending = useChat.getState().send(ws().id, 'claude', 'FAKE_SLOW', context())
    expect(conversation().pending).toMatchObject({ runId: '' })
    useChat.getState().stop(ws().id, 'claude')
    await sending
    await vi.runAllTimersAsync()
    expect(conversation().pending).toBeNull()
    expect(conversation().entries.at(-1)).toMatchObject({ message: { stopped: true } })
  })

  test('a refused send shows the core error as an agent message', async () => {
    fake.agents.status.claude = { installed: false }
    await useChat.getState().send(ws().id, 'claude', 'hi', context())
    expect(conversation().pending).toBeNull()
    expect(conversation().entries.at(-1)).toMatchObject({
      message: { role: 'assistant', error: expect.stringContaining('npm i -g @anthropic-ai/claude-code') },
    })
  })

  test('opening checks the agent once and says how to log in', async () => {
    fake.agents.status.codex = { installed: true, loggedIn: false }
    const check = vi.spyOn(fake, 'agentCheck')
    await useChat.getState().open(ws().id, 'codex')
    await useChat.getState().open(ws().id, 'codex')
    expect(check).toHaveBeenCalledTimes(1)
    expect(conversation('codex').entries).toEqual([
      expect.objectContaining({ message: expect.objectContaining({ error: expect.stringContaining('codex login') }) }),
    ])
    fake.agents.status.codex = { installed: true, loggedIn: true }
  })

  test('a run that fails on login marks the agent logged out, and Check again says when it is back', async () => {
    fake.agents.status.claude = { installed: true, loggedIn: true, account: 'you@example.com · Pro' }
    await useChat.getState().open(ws().id, 'claude')
    expect(useChat.getState().statuses.claude?.account).toBe('you@example.com · Pro')
    await useChat.getState().send(ws().id, 'claude', 'FAKE_AUTH hi', context())
    await vi.runAllTimersAsync()
    expect(useChat.getState().statuses.claude).toEqual({ installed: true, loggedIn: false })

    fake.agents.status.claude = { installed: true, loggedIn: false }
    await useChat.getState().reconnect(ws().id, 'claude')
    expect(conversation().entries.at(-1)).toMatchObject({ kind: 'system', text: "Claude Code still isn't logged in." })
    fake.agents.status.claude = { installed: true, loggedIn: true }
    await useChat.getState().reconnect(ws().id, 'claude')
    expect(conversation().entries.at(-1)).toMatchObject({
      kind: 'system',
      text: 'Claude Code is connected. Send your message again.',
    })
  })

  test('overlapping checks share one CLI run', async () => {
    const check = vi.spyOn(fake, 'agentCheck')
    await Promise.all([useChat.getState().recheck('codex'), useChat.getState().recheck('codex')])
    expect(check).toHaveBeenCalledTimes(1)
    await useChat.getState().recheck('codex')
    expect(check).toHaveBeenCalledTimes(2)
    check.mockRestore()
  })

  test('login opens the CLI login, then checks again when the window gets focus back', async () => {
    const check = vi.spyOn(fake, 'agentCheck')
    await useChat.getState().login('codex')
    expect(fake.agents.logins.at(-1)).toBe('codex')
    expect(check).not.toHaveBeenCalled()
    window.dispatchEvent(new Event('focus'))
    window.dispatchEvent(new Event('focus'))
    await vi.runAllTimersAsync()
    expect(check).toHaveBeenCalledTimes(1)
    check.mockRestore()
  })

  test('events that beat the run id are held, then applied', () => {
    const key = conversationKey('w', 'claude')
    useChat.setState({
      conversations: { [key]: { entries: [], pending: { runId: 'r9', text: '', activity: [] }, loaded: true } },
    })
    const delta = { runId: 'r9', workspaceId: 'w', agent: 'claude', kind: 'text', text: 'early' } as const
    useChat.getState().apply(delta)
    expect(useChat.getState().conversations[key].pending?.text).toBe('')
    useChat.setState({ runs: { r9: key } })
    useChat.getState().apply(delta)
    expect(useChat.getState().conversations[key].pending?.text).toBe('early')
  })

  test('a new chat clears the conversation to one note, and keeps it while a reply runs', async () => {
    await useChat.getState().open(ws().id, 'claude')
    await useChat.getState().send(ws().id, 'claude', 'What is here?', context())
    await vi.runAllTimersAsync()
    await useChat.getState().newChat(ws().id, 'claude')
    expect(conversation().entries).toEqual([
      {
        kind: 'system',
        id: expect.any(String),
        text: 'New chat with Claude Code. The earlier conversation is kept in the inkboard folder.',
      },
    ])
    expect(await fake.agentHistory(ws().id, 'claude')).toEqual([])

    void useChat.getState().send(ws().id, 'claude', 'FAKE_SLOW', context())
    await vi.advanceTimersByTimeAsync(fake.agents.stepMs)
    await useChat.getState().newChat(ws().id, 'claude')
    expect(conversation().entries.some((e) => e.kind === 'message' && e.message.text === 'FAKE_SLOW')).toBe(true)
    useChat.getState().stop(ws().id, 'claude')
    await vi.runAllTimersAsync()
  })

  test('a run the core never ends is closed with the timeout sentence', async () => {
    await useChat.getState().send(ws().id, 'claude', 'FAKE_SLOW', context())
    await vi.advanceTimersByTimeAsync(CHAT_RUN_TIMEOUT_MIN * 60_000)
    expect(conversation().pending).not.toBeNull()
    await vi.advanceTimersByTimeAsync(CHAT_STALL_MARGIN_MS + fake.agents.stepMs * 10)
    expect(conversation().pending).toBeNull()
    expect(
      conversation().entries.some(
        (e) =>
          e.kind === 'message' &&
          e.message.error === "Claude Code didn't finish within 15 minutes, so Inkboard stopped it.",
      ),
    ).toBe(true)
  })

  test('notes are added as system lines', () => {
    useChat.getState().note('w', 'codex', 'Switched to Codex. Same inkboard, separate conversation.')
    expect(useChat.getState().conversations[conversationKey('w', 'codex')].entries).toEqual([
      { kind: 'system', id: expect.any(String), text: 'Switched to Codex. Same inkboard, separate conversation.' },
    ])
  })
})
