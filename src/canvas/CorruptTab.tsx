// A tab file that fails to parse (01 §15): offer the newest backup.
import { useEffect, useState } from 'react'
import { core } from '../ipc/commands'
import { errorMessage, logError } from '../ipc/errors'
import type { BackupInfo } from '../ipc/types'
import { Button } from '../ui/Button'
import { adoptBoard, type CachedBoard } from './storeCache'

const formatTime = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

interface CorruptTabProps {
  workspaceId: string
  tabId: string
  onRestored(board: CachedBoard): void
}

export function CorruptTab({ workspaceId, tabId, onRestored }: CorruptTabProps) {
  const [backup, setBackup] = useState<BackupInfo | null | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    core.boardBackups(workspaceId, tabId).then(
      (list) => setBackup(list[0] ?? null),
      (e) => {
        logError('list backups', e)
        setBackup(null)
      },
    )
  }, [workspaceId, tabId])

  const restore = async () => {
    if (!backup) return
    setBusy(true)
    try {
      const board = await core.boardRestore(workspaceId, tabId, backup.id)
      onRestored(adoptBoard(workspaceId, tabId, board))
    } catch (e) {
      logError('restore backup', e)
      setError(errorMessage(e))
      setBusy(false)
    }
  }

  return (
    <div className="ib-canvas" data-testid="corrupt-tab">
      <div className="ib-canvas-message">
        <div className="ib-dialog" role="alertdialog" aria-label="This tab couldn't be read">
          <div className="ib-dialog-body">
            {backup === undefined ? null : backup ? (
              <p className="ib-dialog-text">
                This tab couldn't be read. A backup from {formatTime(backup.savedAt)} is available. Restore?
              </p>
            ) : (
              <p className="ib-dialog-text">This tab couldn't be read, and it has no backup yet.</p>
            )}
            {error && <div className="ib-field-error">{error}</div>}
          </div>
          {backup && (
            <div className="ib-dialog-foot">
              <Button variant="primary" onClick={restore} disabled={busy} data-testid="restore-backup">
                Restore
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
