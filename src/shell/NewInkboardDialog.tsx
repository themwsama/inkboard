import { useState } from 'react'
import { errorMessage } from '../ipc/errors'
import { useUi } from '../state/uiStore'
import { useWorkspace } from '../state/workspaceStore'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'

/** ⌘⇧N: asks for a name and creates `<root>/<Name>/` with one tab (01 §3). */
export function NewInkboardDialog() {
  const close = () => useUi.getState().setNewInkboardOpen(false)
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const create = async () => {
    if (busy) return
    if (!name.trim()) return setError('Enter a name')
    setBusy(true)
    try {
      await useWorkspace.getState().createWorkspace(name.trim())
      close()
    } catch (e) {
      setError(errorMessage(e))
      setBusy(false)
    }
  }

  return (
    <Dialog
      title="New inkboard"
      width={380}
      onClose={close}
      testId="new-inkboard-dialog"
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" onClick={create} disabled={busy} data-testid="create-inkboard">
            Create
          </Button>
        </>
      }
    >
      <input
        className="ib-input"
        aria-label="Inkboard name"
        placeholder="Biology 201"
        value={name}
        onChange={(e) => {
          setName(e.target.value)
          setError(null)
        }}
        onKeyDown={(e) => e.key === 'Enter' && create()}
      />
      {error && (
        <div className="ib-field-error" role="alert">
          {error}
        </div>
      )}
    </Dialog>
  )
}
