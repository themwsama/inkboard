// Conversations per inkboard and agent, the streaming reply, and agent install/login checks (05 §9).
import { create } from 'zustand'
import { core } from '../ipc/commands'
import { errorMessage, logError } from '../ipc/errors'
import type { AgentId, AgentStatus, ChatContext, ChatDeltaEvent } from '../ipc/types'
import {
  applyDelta,
  conversationKey,
  EMPTY_CONVERSATION,
  localMessage,
  startReply,
  systemEntry,
  withEntry,
  withHistory,
  type ChatEntry,
  type Conversation,
} from './chatModel'
import { AGENT_LOGIN, AGENT_MISSING, newChatLine } from './copy'

/** Events that arrive before `agent_send` returned its run id are held, up to this many. */
const EARLY_EVENT_LIMIT = 500

interface ChatState {
  conversations: Record<string, Conversation>
  /** Run id → the conversation it streams into. */
  runs: Record<string, string>
  statuses: Partial<Record<AgentId, AgentStatus>>
  /** Loads history once and checks the CLI is installed and logged in. */
  open(workspaceId: string, agent: AgentId): Promise<void>
  send(workspaceId: string, agent: AgentId, text: string, context: ChatContext): Promise<void>
  stop(workspaceId: string, agent: AgentId): void
  /** Starts the conversation over: the agent no longer remembers the earlier messages. */
  newChat(workspaceId: string, agent: AgentId): Promise<void>
  apply(delta: ChatDeltaEvent): void
  note(workspaceId: string, agent: AgentId, text: string): void
}

let early: ChatDeltaEvent[] = []
const loading = new Set<string>()
const checking = new Set<AgentId>()
/** Conversations whose Stop came before the core named the run; it is stopped once named. */
const stopAsked = new Set<string>()

export const useChat = create<ChatState>((set, get) => {
  const update = (key: string, change: (c: Conversation) => Conversation) =>
    set({ conversations: { ...get().conversations, [key]: change(get().conversations[key] ?? EMPTY_CONVERSATION) } })
  const add = (key: string, entry: ChatEntry) => update(key, (c) => withEntry(c, entry))
  const notice = (key: string, error: string) =>
    add(key, { kind: 'message', message: localMessage('assistant', '', error) })

  async function check(agent: AgentId, key: string) {
    const known = get().statuses[agent]
    if (known === undefined && !checking.has(agent)) {
      checking.add(agent)
      try {
        set({ statuses: { ...get().statuses, [agent]: await core.agentCheck(agent) } })
      } catch (e) {
        logError(`check ${agent}`, e)
      } finally {
        checking.delete(agent)
      }
    }
    const status = get().statuses[agent]
    if (!status) return
    if (!status.installed) notice(key, AGENT_MISSING[agent])
    else if (status.loggedIn === false) notice(key, AGENT_LOGIN[agent])
  }

  return {
    conversations: {},
    runs: {},
    statuses: {},

    async open(workspaceId, agent) {
      const key = conversationKey(workspaceId, agent)
      if (get().conversations[key]?.loaded || loading.has(key)) return
      loading.add(key)
      try {
        const history = await core.agentHistory(workspaceId, agent)
        update(key, (c) => withHistory(c, history))
        await check(agent, key)
      } catch (e) {
        logError('load chat history', e)
        update(key, (c) => ({ ...c, loaded: true }))
      } finally {
        loading.delete(key)
      }
    },

    async send(workspaceId, agent, text, context) {
      const key = conversationKey(workspaceId, agent)
      if (get().conversations[key]?.pending) return
      add(key, { kind: 'message', message: localMessage('user', text.trim()) })
      // Busy from the click: a reply with no run id yet blocks a second send until the core answers.
      update(key, (c) => startReply(c, ''))
      stopAsked.delete(key)
      try {
        const { runId } = await core.agentSend(workspaceId, agent, text, context)
        set({ runs: { ...get().runs, [runId]: key } })
        update(key, (c) => startReply(c, runId))
        if (stopAsked.delete(key)) core.agentStop(runId).catch((e) => logError('stop agent', e))
        const held = early.filter((d) => d.runId === runId)
        early = early.filter((d) => d.runId !== runId)
        held.forEach((d) => get().apply(d))
      } catch (e) {
        logError('send to agent', e)
        stopAsked.delete(key)
        update(key, (c) => ({ ...c, pending: null }))
        notice(key, errorMessage(e))
      }
    },

    stop(workspaceId, agent) {
      const key = conversationKey(workspaceId, agent)
      const pending = get().conversations[key]?.pending
      if (!pending) return
      if (pending.runId) core.agentStop(pending.runId).catch((e) => logError('stop agent', e))
      else stopAsked.add(key)
    },

    async newChat(workspaceId, agent) {
      const key = conversationKey(workspaceId, agent)
      if (get().conversations[key]?.pending) return
      try {
        await core.agentNewChat(workspaceId, agent)
        update(key, () => withEntry({ ...EMPTY_CONVERSATION, loaded: true }, systemEntry(newChatLine(agent))))
      } catch (e) {
        logError('start a new chat', e)
        notice(key, errorMessage(e))
      }
    },

    apply(delta) {
      const key = get().runs[delta.runId]
      if (!key) {
        early = [...early, delta].slice(-EARLY_EVENT_LIMIT)
        return
      }
      update(key, (c) => applyDelta(c, delta))
      if (delta.kind === 'done' || delta.kind === 'error') {
        const { [delta.runId]: _ended, ...runs } = get().runs
        set({ runs })
      }
    },

    note(workspaceId, agent, text) {
      add(conversationKey(workspaceId, agent), systemEntry(text))
    },
  }
})
