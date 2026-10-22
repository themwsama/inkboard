import { useUi } from '../state/uiStore'
import { Button } from './Button'
import { Dialog } from './Dialog'

export function ConfirmDialog() {
  const request = useUi((s) => s.confirm)
  const close = useUi((s) => s.closeConfirm)
  if (!request) return null
  const ok = () => {
    close()
    request.onOk()
  }
  return (
    <Dialog
      title={request.title}
      onClose={close}
      testId="confirm-dialog"
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant={request.danger ? 'danger' : 'primary'} onClick={ok} data-testid="confirm-ok">
            {request.okLabel}
          </Button>
        </>
      }
    >
      <p className="ib-dialog-text">{request.message}</p>
    </Dialog>
  )
}
