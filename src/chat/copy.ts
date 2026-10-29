// Chat wording the spec fixes (01 §10, 05 §1). The Rust core uses the same sentences (agents/mod.rs).
import type { AgentId } from '../ipc/types'

export const AGENT_LABEL: Record<AgentId, string> = { claude: 'Claude Code', codex: 'Codex' }

export const AGENT_MISSING: Record<AgentId, string> = {
  claude: "Claude Code isn't installed. Install: `npm i -g @anthropic-ai/claude-code`",
  codex: "Codex isn't installed. Install: `npm i -g @openai/codex`",
}

export const AGENT_LOGIN: Record<AgentId, string> = {
  claude: "Claude Code isn't logged in. Open Terminal, run `claude` and log in.",
  codex: "Codex isn't logged in. Open Terminal and run `codex login`.",
}

export const agentSwitchedLine = (agent: AgentId) =>
  `Switched to ${AGENT_LABEL[agent]}. Same inkboard, separate conversation.`

export const inkboardSwitchedLine = (name: string) => `Switched to ${name}. I only see this inkboard's files.`

export const newChatLine = (agent: AgentId) =>
  `New chat with ${AGENT_LABEL[agent]}. The earlier conversation is kept in the inkboard folder.`

export const thinkingLine = (agent: AgentId) => `${AGENT_LABEL[agent]} is thinking…`

export const whoLine = (agent: AgentId, inkboard: string) => `${AGENT_LABEL[agent]} · in ${inkboard}`
