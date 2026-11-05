import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { flagState } from '../../features/flags'
import type { ChatDeltaEvent } from '../types'
import { FakeCore } from './fakeCore'

function setup(flags = 'all-on') {
  const core = new FakeCore({ features: flagState(flags).features })
  const ws = core.workspaceByName('Welcome')!.manifest
  const deltas: ChatDeltaEvent[] = []
  void core.listen('chat-delta', (d) => deltas.push(d))
  const context = { tabId: ws.tabs[0].id, selection: [] }
  return { core, ws, deltas, context }
}

const ended = (deltas: ChatDeltaEvent[], runId: string) =>
  deltas.find((d) => d.runId === runId && (d.kind === 'done' || d.kind === 'error'))

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('fake agents', () => {
  test('a reply streams a read line and text, then is saved with the question', async () => {
    const { core, ws, deltas, context } = setup()
    const { runId } = await core.agentSend(ws.id, 'claude', " What's here? ", context)
    expect(core.agents.running).toBe(1)
    await vi.runAllTimersAsync()
    expect(deltas[0]).toMatchObject({ kind: 'tool', line: 'read tabs/getting-started.md' })
    const end = ended(deltas, runId)
    expect(end).toMatchObject({ kind: 'done' })
    const text = deltas.flatMap((d) => (d.kind === 'text' ? [d.text] : [])).join('')
    expect(text).toContain('**Getting started**')
    const history = await core.agentHistory(ws.id, 'claude')
    expect(history.map((m) => m.role)).toEqual(['user', 'assistant'])
    expect(history[0].text).toBe("What's here?")
    expect(await core.agentHistory(ws.id, 'codex')).toEqual([])
    expect(core.agents.running).toBe(0)
    expect(core.agents.sent).toHaveLength(1)
  })

  test('stop ends a slow run as stopped, and only one run per inkboard', async () => {
    const { core, ws, deltas, context } = setup()
    const { runId } = await core.agentSend(ws.id, 'codex', 'FAKE_SLOW', context)
    await vi.advanceTimersByTimeAsync(500)
    await expect(core.agentSend(ws.id, 'claude', 'hi', context)).rejects.toMatchObject({ code: 'conflict' })
    expect(ended(deltas, runId)).toBeUndefined()
    await core.agentStop(runId)
    expect(ended(deltas, runId)).toMatchObject({ kind: 'done', message: { stopped: true, text: 'Let me look' } })
    await core.agentStop(runId)
    expect(core.agents.running).toBe(0)
  })

  test('a new chat sets the conversation aside, and waits for a running reply', async () => {
    const { core, ws, context } = setup()
    await core.agentSend(ws.id, 'claude', 'hi', context)
    await vi.runAllTimersAsync()
    const { runId } = await core.agentSend(ws.id, 'claude', 'FAKE_SLOW', context)
    await expect(core.agentNewChat(ws.id, 'claude')).rejects.toMatchObject({ code: 'conflict' })
    await core.agentStop(runId)
    await core.agentNewChat(ws.id, 'claude')
    expect(await core.agentHistory(ws.id, 'claude')).toEqual([])
    expect(core.agents.archived).toHaveLength(1)
    expect(core.agents.archived[0].map((m) => m.text)).toContain('hi')
  })

  test('a logged-out agent ends with the login command', async () => {
    const { core, ws, deltas, context } = setup()
    const { runId } = await core.agentSend(ws.id, 'codex', 'FAKE_AUTH', context)
    await vi.runAllTimersAsync()
    expect(ended(deltas, runId)).toMatchObject({
      kind: 'error',
      message: { error: "Codex isn't logged in. Open Terminal and run `codex login`." },
    })
    core.agents.status.claude = { installed: true, loggedIn: false }
    const second = await core.agentSend(ws.id, 'claude', 'hi', context)
    await vi.runAllTimersAsync()
    expect(ended(deltas, second.runId)).toMatchObject({ kind: 'error' })
  })

  test('a missing CLI, bad text or unknown inkboard start nothing', async () => {
    const { core, ws, context } = setup()
    core.agents.status.claude = { installed: false }
    await expect(core.agentSend(ws.id, 'claude', 'hi', context)).rejects.toMatchObject({
      code: 'agent_missing',
      message: "Claude Code isn't installed. Install: `npm i -g @anthropic-ai/claude-code`",
    })
    expect(await core.agentCheck('claude')).toEqual({ installed: false })
    await expect(core.agentLogin('claude')).rejects.toMatchObject({ code: 'agent_missing' })
    await expect(core.agentSend(ws.id, 'codex', '  ', context)).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(core.agentSend(ws.id, 'codex', 'x'.repeat(20_001), context)).rejects.toMatchObject({
      code: 'invalid_input',
    })
    await expect(core.agentSend('nope', 'codex', 'hi', context)).rejects.toMatchObject({ code: 'not_found' })
    expect(core.agents.running).toBe(0)
  })

  test('with chat off every agent command is refused', async () => {
    const { core, ws, context } = setup('no-chat')
    const disabled = { code: 'feature_disabled' }
    await expect(core.agentSend(ws.id, 'claude', 'hi', context)).rejects.toMatchObject(disabled)
    await expect(core.agentHistory(ws.id, 'claude')).rejects.toMatchObject(disabled)
    await expect(core.agentCheck('claude')).rejects.toMatchObject(disabled)
    await expect(core.agentLogin('claude')).rejects.toMatchObject(disabled)
    await expect(core.agentStop('r_1')).rejects.toMatchObject(disabled)
    expect(core.agents.running).toBe(0)
  })

  test('a new inkboard chats with the default agent', async () => {
    const { core } = setup()
    await core.settingsSet({ ...(await core.settingsGet()), defaultAgent: 'codex' })
    const { id } = await core.workspaceCreate('Chemistry')
    expect((await core.workspaceOpen(id)).agent).toBe('codex')
  })

  test('the inkboard remembers its agent', async () => {
    const { core, ws } = setup()
    expect((await core.workspaceUpdate(ws.id, { agent: 'codex' })).agent).toBe('codex')
    await expect(core.workspaceUpdate(ws.id, { agent: 'gpt' as never })).rejects.toMatchObject({
      code: 'invalid_input',
    })
  })
})
