import { useUi } from '../state/uiStore'
import { Icon } from '../ui/Icon'
import { Tooltip } from '../ui/Tooltip'

/** The robot at the canvas edge while chat is hidden (01 §4). It stays still: no idle animation. */
export function ChatReopenButton() {
  return (
    <div className="ib-app-reopen">
      <Tooltip label="Open chat" keyHint="⌘J" side="left">
        <button
          type="button"
          className="ib-reopen"
          aria-label="Open chat (⌘J)"
          data-tour="chat"
          onClick={() => useUi.getState().setChatOpen(true)}
        >
          <Icon name="robot" size={22} />
        </button>
      </Tooltip>
    </div>
  )
}
