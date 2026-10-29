// The chat's presentational pieces, after design-system/components (Bubble, AgentPicker, …).
import type { CSSProperties, ReactNode } from 'react'
import { AGENTS, type AgentId, type ChatMessage } from '../ipc/types'
import { cx } from '../ui/cx'
import { Icon } from '../ui/Icon'
import { AGENT_LABEL, thinkingLine, whoLine } from './copy'
import { Markdown } from './ChatMarkdown'

interface AgentPickerProps {
  value: AgentId
  disabled?: boolean
  onChange(agent: AgentId): void
}

export function AgentPicker({ value, disabled, onChange }: AgentPickerProps) {
  return (
    <div className="ib-seg" role="radiogroup" aria-label="Agent" data-v={value}>
      <span className="ib-seg-thumb" />
      {AGENTS.map((agent) => (
        <button
          key={agent}
          type="button"
          role="radio"
          aria-checked={value === agent}
          className={cx(value === agent && 'is-active')}
          disabled={disabled}
          onClick={() => agent !== value && onChange(agent)}
        >
          {AGENT_LABEL[agent]}
        </button>
      ))}
    </div>
  )
}

function Activity({ lines }: { lines: readonly string[] }) {
  return lines.map((line, i) => (
    <div key={i} className="ib-activity">
      <Icon name={line.startsWith('read') ? 'file' : 'check'} size={12} />
      {line}
    </div>
  ))
}

export function UserBubble({ text }: { text: string }) {
  return (
    <div className="ib-msg ib-msg-user">
      <div className="ib-bubble">{text}</div>
    </div>
  )
}

interface AgentBubbleProps {
  agent: AgentId
  inkboard: string
  text: string
  activity?: readonly string[]
  error?: string
  detail?: string
  stopped?: boolean
  /** Buttons under the error, e.g. to log in again. */
  actions?: ReactNode
}

/** A reply; errors show as the agent's own message, with the fix command (01 §10). */
export function AgentBubble({
  agent,
  inkboard,
  text,
  activity = [],
  error,
  detail,
  stopped,
  actions,
}: AgentBubbleProps) {
  return (
    <div className="ib-msg ib-msg-agent" data-testid="agent-message">
      <div className="ib-msg-who">{whoLine(agent, inkboard)}</div>
      {text && (
        <div className="ib-bubble">
          <Markdown text={text} />
        </div>
      )}
      {error && (
        <div className="ib-bubble ib-msg-error" role="alert">
          <Markdown text={error} />
        </div>
      )}
      {error && actions}
      {detail && (
        <details className="ib-msg-note">
          <summary>Details</summary>
          <pre>{detail}</pre>
        </details>
      )}
      <Activity lines={activity} />
      {stopped && <div className="ib-msg-note">Stopped</div>}
    </div>
  )
}

export function MessageView({
  message,
  agent,
  inkboard,
  detail,
  actions,
}: {
  message: ChatMessage
  agent: AgentId
  inkboard: string
  detail?: string
  actions?: ReactNode
}) {
  if (message.role === 'user') return <UserBubble text={message.text} />
  return (
    <AgentBubble
      agent={agent}
      inkboard={inkboard}
      text={message.text}
      activity={message.activity}
      error={message.error}
      detail={detail}
      stopped={message.stopped}
      actions={actions}
    />
  )
}

export function SystemLine({ text }: { text: string }) {
  return (
    <div className="ib-sysline">
      <span>{text}</span>
    </div>
  )
}

export function TypingIndicator({ agent }: { agent: AgentId }) {
  return (
    <div className="ib-typing" role="status">
      <span className="ib-typing-dots" aria-hidden>
        <i />
        <i />
        <i />
      </span>
      {thinkingLine(agent)}
    </div>
  )
}

export function Suggestions({ items, onPick }: { items: readonly string[]; onPick(text: string): void }) {
  return (
    <div className="ib-suggest">
      {items.map((s, i) => (
        <button
          key={s}
          type="button"
          className="ib-chip ib-chip-suggest"
          style={{ '--i': i } as CSSProperties}
          onClick={() => onPick(s)}
        >
          <Icon name="sparkle" size={13} />
          {s}
        </button>
      ))}
    </div>
  )
}

export function ContextChips({ tab, selection }: { tab: string | null; selection: string | null }) {
  return (
    <div className="ib-ctxchips" data-testid="chat-context">
      {tab && <span className="ib-chip">Tab: {tab}</span>}
      {selection && <span className="ib-chip">Selection: {selection}</span>}
    </div>
  )
}
