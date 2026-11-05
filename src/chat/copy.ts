// Chat wording the spec fixes (01 §10, 05 §1). The Rust core uses the same sentences (agents/mod.rs).
import type { AgentId } from '../ipc/types'

export const AGENT_LABEL: Record<AgentId, string> = { claude: 'Claude Code', codex: 'Codex' }

export const AGENT_INSTALL: Record<AgentId, string> = {
  claude: 'npm i -g @anthropic-ai/claude-code',
  codex: 'npm i -g @openai/codex',
}

export const AGENT_MISSING: Record<AgentId, string> = {
  claude: `Claude Code isn't installed. Install: \`${AGENT_INSTALL.claude}\``,
  codex: `Codex isn't installed. Install: \`${AGENT_INSTALL.codex}\``,
}

export const AGENT_LOGIN: Record<AgentId, string> = {
  claude: "Claude Code isn't logged in. Open Terminal, run `claude` and log in.",
  codex: "Codex isn't logged in. Open Terminal and run `codex login`.",
}

/** What Settings → Agents shows for each connection state. */
export const AGENT_STATE_LABEL = {
  connected: 'Connected',
  loggedOut: 'Not logged in',
  missing: 'Not installed',
  unknown: "Couldn't check",
  checking: 'Checking…',
} as const

export const reconnectedLine = (agent: AgentId) => `${AGENT_LABEL[agent]} is connected. Send your message again.`

export const stillLoggedOutLine = (agent: AgentId) => `${AGENT_LABEL[agent]} still isn't logged in.`

export const agentSwitchedLine = (agent: AgentId) =>
  `Switched to ${AGENT_LABEL[agent]}. Same inkboard, separate conversation.`

export const inkboardSwitchedLine = (name: string) => `Switched to ${name}. I only see this inkboard's files.`

export const newChatLine = (agent: AgentId) =>
  `New chat with ${AGENT_LABEL[agent]}. The earlier conversation is kept in the inkboard folder.`

/** The core's own sentence for a run it stopped at the timeout (agents/run.rs). */
export const runTimeoutLine = (agent: AgentId, minutes: number) =>
  `${AGENT_LABEL[agent]} didn't finish within ${minutes} minutes, so Inkboard stopped it.`

/** Read out by screen readers when a reply finishes (the chat body is not a live region). */
export const repliedLine = (agent: AgentId) => `${AGENT_LABEL[agent]} replied`

export const thinkingLine = (agent: AgentId) => `${AGENT_LABEL[agent]} is thinking…`

export const whoLine = (agent: AgentId, inkboard: string) => `${AGENT_LABEL[agent]} · in ${inkboard}`
