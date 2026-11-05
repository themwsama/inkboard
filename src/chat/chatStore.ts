// Conversations per inkboard and agent, the streaming reply, and agent install/login checks (05 §9).
import { create } from 'zustand'
import { CHAT_RUN_TIMEOUT_MIN, CHAT_STALL_MARGIN_MS } from '../app/constants'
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
import { AGENT_LOGIN, AGENT_MISSING, newChatLine, reconnectedLine, runTimeoutLine, stillLoggedOutLine } from './copy'

/** Events that arrive before `agent_send` returned its run id are held, up to this many. */
const EARLY_EVENT_LIMIT = 500

interface ChatState {
  conversations: Record<string, Conversation>
  /** Run id → the conversation it streams into. */
  runs: Record<string, string>
  statuses: Partial<Record<AgentId, AgentStatus>>
  /** Loads history once and checks the CLI is installed and logged in. */
  open(workspaceId: string, agent: AgentId): Promise<void>
  /** Asks the CLI again whether it is installed and logged in (Settings → Agents, focus, Check again). */
  recheck(agent: AgentId): Promise<AgentStatus | undefined>
  /** Opens the CLI's login in Terminal, then checks again when the window gets focus back. */
  login(agent: AgentId): Promise<void>
  /** Check again from a failed reply: says in the conversation whether the agent is back. */
  reconnect(workspaceId: string, agent: AgentId): Promise<void>
  send(workspaceId: string, agent: AgentId, text: string, context: ChatContext): Promise<void>
  stop(workspaceId: string, agent: AgentId): void
  /** Starts the conversation over: the agent no longer remembers the earlier messages. */
  newChat(workspaceId: string, agent: AgentId): Promise<void>
  apply(delta: ChatDeltaEvent): void
  note(workspaceId: string, agent: AgentId, text: string): void
}

let early: ChatDeltaEvent[] = []
const loading = new Set<string>()
/** Checks in flight, so overlapping asks share one CLI run. */
const checking = new Map<AgentId, Promise<AgentStatus | undefined>>()
/** Conversations whose Stop came before the core named the run; it is stopped once named. */
const stopAsked = new Set<string>()

/** Per conversation: ends a reply the core never finished (restarted, or its last event was lost). */
const watchdogs = new Map<string, ReturnType<typeof setTimeout>>()
const STALL_MS = CHAT_RUN_TIMEOUT_MIN * 60_000 + CHAT_STALL_MARGIN_MS

export const useChat = create<ChatState>((set, get) => {
  const update = (key: string, change: (c: Conversation) => Conversation) =>
    set({ conversations: { ...get().conversations, [key]: change(get().conversations[key] ?? EMPTY_CONVERSATION) } })
  const add = (key: string, entry: ChatEntry) => update(key, (c) => withEntry(c, entry))
  const notice = (key: string, error: string) =>
    add(key, { kind: 'message', message: localMessage('assistant', '', error) })

  const disarm = (key: string) => {
    clearTimeout(watchdogs.get(key))
    watchdogs.delete(key)
  }
  /** (Re)starts the silence timer; every event from the run restarts it. */
  const arm = (key: string, agent: AgentId) => {
    disarm(key)
    watchdogs.set(
      key,
      setTimeout(() => {
        watchdogs.delete(key)
        const pending = get().conversations[key]?.pending
        if (!pending) return
        // If the run is somehow alive, its late end event finds no pending reply and only frees the run id.
        if (pending.runId) core.agentStop(pending.runId).catch((e) => logError('stop agent', e))
        update(key, (c) => ({ ...c, pending: null }))
        notice(key, runTimeoutLine(agent, CHAT_RUN_TIMEOUT_MIN))
      }, STALL_MS),
    )
  }

  const setStatus = (agent: AgentId, status: AgentStatus) => set({ statuses: { ...get().statuses, [agent]: status } })

  function fetchStatus(agent: AgentId): Promise<AgentStatus | undefined> {
    const running = checking.get(agent)
    if (running) return running
    const asked = core
      .agentCheck(agent)
      .then((status) => {
        setStatus(agent, status)
        return status
      })
      .catch((e) => {
        logError(`check ${agent}`, e)
        return undefined
      })
      .finally(() => checking.delete(agent))
    checking.set(agent, asked)
    return asked
  }

  async function check(agent: AgentId, key: string) {
    const status = get().statuses[agent] ?? (await fetchStatus(agent))
    if (!status) return
    if (!status.installed) notice(key, AGENT_MISSING[agent])
    else if (status.loggedIn === false) notice(key, AGENT_LOGIN[agent])
  }

  return {
    conversations: {},
    runs: {},
    statuses: {},

    recheck: fetchStatus,

    async login(agent) {
      await core.agentLogin(agent)
      window.addEventListener('focus', () => void fetchStatus(agent), { once: true })
    },

    async reconnect(workspaceId, agent) {
      const key = conversationKey(workspaceId, agent)
      const status = await fetchStatus(agent)
      if (!status) return
      if (!status.installed) notice(key, AGENT_MISSING[agent])
      else if (status.loggedIn === false) add(key, systemEntry(stillLoggedOutLine(agent)))
      else add(key, systemEntry(reconnectedLine(agent)))
    },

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
      arm(key, agent)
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
        disarm(key)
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
      if (delta.kind === 'done' || delta.kind === 'error') disarm(key)
      else if (get().conversations[key]?.pending) arm(key, delta.agent)
      // A run that failed on login means the account is no longer connected (Settings → Agents).
      if (delta.kind === 'error' && delta.message.error === AGENT_LOGIN[delta.agent]) {
        const { account: _gone, ...known } = get().statuses[delta.agent] ?? { installed: true }
        setStatus(delta.agent, { ...known, installed: true, loggedIn: false })
      }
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
