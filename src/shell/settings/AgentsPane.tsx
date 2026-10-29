// Settings → Agents (01 §13): whether each agent CLI is installed and logged in, and the way to fix it.
import { useEffect, useState } from 'react'
import { useChat } from '../../chat/chatStore'
import { AGENT_INSTALL, AGENT_LABEL, AGENT_STATE_LABEL } from '../../chat/copy'
import { openAgentLogin } from '../../chat/ReconnectActions'
import { AGENTS, type AgentId, type AgentStatus } from '../../ipc/types'
import { Button } from '../../ui/Button'
import { cx } from '../../ui/cx'

type AgentState = keyof typeof AGENT_STATE_LABEL

export function agentState(status: AgentStatus | undefined, checking: boolean): AgentState {
  if (checking && !status) return 'checking'
  if (!status) return 'unknown'
  if (!status.installed) return 'missing'
  if (status.loggedIn === true) return 'connected'
  if (status.loggedIn === false) return 'loggedOut'
  return 'unknown'
}

/** Checks every agent now, and again each time the window gets focus back (after a login in Terminal). */
function useAgentChecks() {
  const [checking, setChecking] = useState<Partial<Record<AgentId, boolean>>>({})
  useEffect(() => {
    const checkAll = () =>
      AGENTS.forEach((agent) => {
        setChecking((c) => ({ ...c, [agent]: true }))
        void useChat
          .getState()
          .recheck(agent)
          .finally(() => setChecking((c) => ({ ...c, [agent]: false })))
      })
    checkAll()
    window.addEventListener('focus', checkAll)
    return () => window.removeEventListener('focus', checkAll)
  }, [])
  return checking
}

export function AgentsPane() {
  const statuses = useChat((s) => s.statuses)
  const checking = useAgentChecks()
  return (
    <>
      <div className="ib-setting-label">Accounts</div>
      <p className="ib-agents-hint">
        Chat uses the Claude Code and Codex apps on this Mac, with the accounts they're logged into. Inkboard never sees
        your password.
      </p>
      <div className="ib-agents">
        {AGENTS.map((agent) => (
          <AgentRow
            key={agent}
            agent={agent}
            status={statuses[agent]}
            checking={!!checking[agent]}
            onCheck={() => void useChat.getState().recheck(agent)}
          />
        ))}
      </div>
    </>
  )
}

interface AgentRowProps {
  agent: AgentId
  status: AgentStatus | undefined
  checking: boolean
  onCheck(): void
}

function AgentRow({ agent, status, checking, onCheck }: AgentRowProps) {
  const state = agentState(status, checking)
  const details = [status?.account, status?.version].filter(Boolean).join(' · ')
  return (
    <div className="ib-agent-row" data-testid={`agent-${agent}`} data-state={state}>
      <div className="ib-agent-main">
        <span className="ib-agent-name">{AGENT_LABEL[agent]}</span>
        <span className={cx('ib-agent-state', `is-${state}`)} role="status">
          <span className="ib-agent-dot" aria-hidden="true" />
          {AGENT_STATE_LABEL[state]}
        </span>
      </div>
      {state === 'missing' ? (
        <code className="ib-agent-detail">{AGENT_INSTALL[agent]}</code>
      ) : (
        details && <div className="ib-agent-detail">{details}</div>
      )}
      <div className="ib-agent-actions">
        {(state === 'loggedOut' || state === 'unknown') && status?.installed && (
          <Button size="sm" variant="primary" onClick={() => openAgentLogin(agent)}>
            Log in…
          </Button>
        )}
        <Button size="sm" disabled={checking} onClick={onCheck}>
          Check again
        </Button>
      </div>
    </div>
  )
}
