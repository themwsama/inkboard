import { useState } from 'react'
import { core } from '../ipc/commands'
import { errorMessage } from '../ipc/errors'
import { useSettings } from '../state/settingsStore'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { changeRoot } from './settings/GeneralPane'
import { startTourOnFirstLaunch } from './startup'

/** Shown when the notes folder is missing or can't be written (01 §2). It can't be dismissed. */
export function RootPicker() {
  const current = useSettings((s) => s.view?.rootFolder ?? '')
  const [error, setError] = useState<string | null>(null)

  const choose = async () => {
    try {
      const picked = await core.pickFolder(current || undefined)
      if (!picked) return
      const view = await changeRoot(picked)
      setError(view.rootOk ? null : "Inkboard can't write to that folder. Choose another.")
      if (view.rootOk) startTourOnFirstLaunch(view)
    } catch (e) {
      setError(errorMessage(e))
    }
  }

  return (
    <Dialog
      title="Choose a notes folder"
      width={420}
      testId="root-picker"
      footer={
        <Button variant="primary" onClick={choose} data-testid="choose-root">
          Choose…
        </Button>
      }
    >
      <div className="ib-root-picker">
        <p className="ib-dialog-text">
          Inkboard keeps every inkboard as a folder of files on this Mac.
          {current && ` It can't open ${current}.`}
        </p>
        {error && (
          <div className="ib-field-error" role="alert">
            {error}
          </div>
        )}
      </div>
    </Dialog>
  )
}
