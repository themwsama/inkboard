// The fake core's Claude Code and Codex (09 §3). Replies stream as `chat-delta` events with the Rust
// runner's rules: chat gating, one run per inkboard, Stop, the not-installed and not-logged-in copy.
// Words in a message pick other behavior: FAKE_SLOW streams until stopped, FAKE_AUTH fails to log in.
import { AGENT_LABEL, AGENT_LOGIN, AGENT_MISSING } from '../../chat/copy'
import type { AgentId, AgentStatus, AppError, ChatContext, ChatDeltaEvent, ChatMessage, TabMeta } from '../types'
import { invalid } from './names'

const HISTORY_LIMIT = 200
const MAX_MESSAGE_CHARS = 20_000
const STEP_MS = 40

export interface FakeAgentHost {
  chatOn(): boolean
  canDraw(): boolean
  draw(workspaceId: string, tabId: string, title: string): Promise<void>
  /** The inkboard's name and tabs; throws `not_found` for an unknown id. */
  workspace(id: string): { name: string; tabs: TabMeta[] }
  emit(event: ChatDeltaEvent): void
}

/** One step of a scripted reply; `null` ends it. */
type Step = () => { tool?: string; text?: string; error?: string; wait?: true } | null

interface Run {
  runId: string
  workspaceId: string
  agent: AgentId
  user: ChatMessage
  text: string
  activity: string[]
  timer: ReturnType<typeof setTimeout> | null
}

const disabled = (): AppError => ({ code: 'feature_disabled', message: 'Chat is turned off' })

let nextRun = 1
let nextMessage = 1
const messageId = () => `m_fake${nextMessage++}`

const busy = (): AppError => ({ code: 'conflict', message: 'Wait for the current reply to finish, or stop it.' })

export class FakeAgents {
  /** Test controls: what `agent_check` reports, and whether a send can start. */
  status: Record<AgentId, AgentStatus> = {
    claude: { installed: true, version: '2.1.308 (Claude Code)', loggedIn: true, account: 'you@example.com · Pro' },
    codex: { installed: true, version: 'codex-cli 0.163.0', loggedIn: true, account: 'ChatGPT' },
  }
  /** Agents whose login was opened in Terminal, for assertions. */
  readonly logins: AgentId[] = []
  /** Every message that started a run, for assertions. */
  readonly sent: { workspaceId: string; agent: AgentId; text: string; context: ChatContext }[] = []
  stepMs = STEP_MS
  /** Conversations a New chat set aside, oldest first. */
  readonly archived: ChatMessage[][] = []
  private history = new Map<string, ChatMessage[]>()
  private runs = new Map<string, Run>()

  constructor(private host: FakeAgentHost) {}

  /** Agent processes running now; none may exist with chat off. */
  get running(): number {
    return this.runs.size
  }

  private gate() {
    if (!this.host.chatOn()) throw disabled()
  }

  async check(agent: AgentId): Promise<AgentStatus> {
    this.gate()
    return { ...this.status[agent] }
  }

  async login(agent: AgentId): Promise<void> {
    this.gate()
    if (!this.status[agent].installed) throw { code: 'agent_missing', message: AGENT_MISSING[agent] } satisfies AppError
    this.logins.push(agent)
  }

  async load(workspaceId: string, agent: AgentId): Promise<ChatMessage[]> {
    this.gate()
    this.host.workspace(workspaceId)
    return structuredClone(this.history.get(`${workspaceId}/${agent}`) ?? []).slice(-HISTORY_LIMIT)
  }

  /** As the core: the old conversation is kept aside, here in `archived`. */
  async newChat(workspaceId: string, agent: AgentId): Promise<void> {
    this.gate()
    this.host.workspace(workspaceId)
    if ([...this.runs.values()].some((r) => r.workspaceId === workspaceId)) throw busy()
    const key = `${workspaceId}/${agent}`
    this.archived.push(this.history.get(key) ?? [])
    this.history.delete(key)
  }

  async send(workspaceId: string, agent: AgentId, raw: string, context: ChatContext): Promise<{ runId: string }> {
    this.gate()
    const text = raw.trim()
    if (!text) throw invalid('Type a message first')
    if (text.length > MAX_MESSAGE_CHARS) throw invalid('That message is too long')
    const ws = this.host.workspace(workspaceId)
    if ([...this.runs.values()].some((r) => r.workspaceId === workspaceId)) throw busy()
    if (!this.status[agent].installed) throw { code: 'agent_missing', message: AGENT_MISSING[agent] } satisfies AppError
    const runId = `r_fake${nextRun++}`
    const user: ChatMessage = {
      id: messageId(),
      role: 'user',
      text,
      context: { tabId: context.tabId, selection: context.selection.map((s) => s.id) },
      at: new Date().toISOString(),
    }
    this.sent.push({ workspaceId, agent, text, context: structuredClone(context) })
    const run: Run = { runId, workspaceId, agent, user, text: '', activity: [], timer: null }
    this.runs.set(runId, run)
    if (/make a mind map of my notes/i.test(text) && this.host.canDraw() && context.tabId) {
      const base = { runId, workspaceId, agent }
      run.activity.push('add_diagram')
      this.host.emit({ ...base, kind: 'tool', line: 'add_diagram' })
      void this.host.draw(workspaceId, context.tabId, 'My notes').then(
        () => this.play(run, [() => ({ text: 'Made a mind map of your notes.' })]),
        (error) => this.finish(run, { error: String(error) }),
      )
      return { runId }
    }
    this.play(run, this.script(agent, text, ws, context))
    return { runId }
  }

  async stop(runId: string): Promise<void> {
    this.gate()
    const run = this.runs.get(runId)
    if (run) this.finish(run, { stopped: true })
  }

  /** What the pretend agent does, step by step. */
  private script(agent: AgentId, text: string, ws: { name: string; tabs: TabMeta[] }, context: ChatContext): Step[] {
    if (text.includes('FAKE_AUTH') || this.status[agent].loggedIn === false) {
      return [() => ({ error: AGENT_LOGIN[agent] })]
    }
    const tab = ws.tabs.find((t) => t.id === context.tabId)
    const mirror = tab ? tab.file.replace(/\.board\.json$/, '.md') : 'workspace.json'
    const steps: Step[] = [() => ({ tool: `read ${mirror}` })]
    if (text.includes('FAKE_SLOW')) return [...steps, () => ({ text: 'Let me look' }), () => ({ wait: true as const })]
    if (text.includes('FAKE_CITE')) {
      // Cites the last tab (and the selected item, if any), an unknown tab, and a time in a video.
      const last = ws.tabs[ws.tabs.length - 1]
      const item = context.selection[0]?.id
      const reply = `See [${last.title}](inkboard:tab/${last.id}${item ? `#${item}` : ''}) and [Ghost](inkboard:tab/t_gone). The proof starts at [1:23] and ends at [1:02:05]. Source: https://www.youtube.com/watch?v=capCapCap01`
      return [...steps, ...reply.split(/(?<= )/).map((w) => () => ({ text: w }))]
    }
    const where = tab ? `**${tab.title}**` : `**${ws.name}**`
    const words = `${AGENT_LABEL[agent]} here. On ${where} I see:\n\n- your notes\n- one sheet`.split(/(?<= )/)
    return [...steps, ...words.map((w) => () => ({ text: w }))]
  }

  private play(run: Run, steps: Step[]) {
    const [step, ...rest] = steps
    run.timer = setTimeout(() => {
      if (!this.runs.has(run.runId)) return
      const out = step?.()
      if (!out) return this.finish(run, {})
      if (out.error) return this.finish(run, { error: out.error })
      if (out.wait) return
      const base = { runId: run.runId, workspaceId: run.workspaceId, agent: run.agent }
      if (out.tool) {
        run.activity.push(out.tool)
        this.host.emit({ ...base, kind: 'tool', line: out.tool })
      }
      if (out.text) {
        run.text += out.text
        this.host.emit({ ...base, kind: 'text', text: out.text })
      }
      this.play(run, rest)
    }, this.stepMs)
  }

  private finish(run: Run, end: { stopped?: boolean; error?: string }) {
    if (run.timer) clearTimeout(run.timer)
    this.runs.delete(run.runId)
    const reply: ChatMessage = {
      id: messageId(),
      role: 'assistant',
      text: run.text,
      ...(run.activity.length ? { activity: [...run.activity] } : {}),
      runId: run.runId,
      ...(end.error ? { error: end.error } : {}),
      ...(end.stopped ? { stopped: true } : {}),
      at: new Date().toISOString(),
    }
    const key = `${run.workspaceId}/${run.agent}`
    this.history.set(key, [...(this.history.get(key) ?? []), run.user, reply])
    const base = { runId: run.runId, workspaceId: run.workspaceId, agent: run.agent }
    this.host.emit({ ...base, kind: end.error ? 'error' : 'done', message: reply })
  }
}
