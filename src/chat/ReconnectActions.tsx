// The way back from a run that failed on login (01 §15): log in again in Terminal, then check again.
import { errorMessage, logError } from '../ipc/errors'
import type { AgentId } from '../ipc/types'
import { useUi } from '../state/uiStore'
import { Button } from '../ui/Button'
import { useChat } from './chatStore'

/** Opens the CLI's login in Terminal; a failure shows as a toast. */
export function openAgentLogin(agent: AgentId) {
  useChat
    .getState()
    .login(agent)
    .catch((e) => {
      logError(`log in to ${agent}`, e)
      useUi.getState().toast(errorMessage(e), 'close')
    })
}

export function ReconnectActions({ workspaceId, agent }: { workspaceId: string; agent: AgentId }) {
  return (
    <div className="ib-msg-actions" data-testid="reconnect-actions">
      <Button size="sm" variant="primary" onClick={() => openAgentLogin(agent)}>
        Log in…
      </Button>
      <Button size="sm" onClick={() => void useChat.getState().reconnect(workspaceId, agent)}>
        Check again
      </Button>
      <Button size="sm" onClick={() => useUi.getState().openSettings('agents')}>
        Agent settings
      </Button>
    </div>
  )
}
