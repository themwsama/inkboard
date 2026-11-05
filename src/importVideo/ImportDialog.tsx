// Import video (01 §11): a YouTube link, two options, and the steps ticking off as the job runs.
import { useState } from 'react'
import { agentOf } from '../chat/ChatPanel'
import { useSettings } from '../state/settingsStore'
import { useWorkspace } from '../state/workspaceStore'
import { Button } from '../ui/Button'
import { Checkbox } from '../ui/Checkbox'
import { cx } from '../ui/cx'
import { Dialog } from '../ui/Dialog'
import { Icon } from '../ui/Icon'
import { StepList } from '../ui/StepList'
import { stepViews, useImport } from './importStore'
import { NOT_YOUTUBE, youtubeId } from './youtubeUrl'
import { useOnline } from './useOnline'
import './importVideo.css'

export function ImportDialog() {
  const job = useImport()
  const features = useSettings((s) => s.features)
  const manifest = useWorkspace((s) => s.manifest)
  const online = useOnline()
  const [url, setUrl] = useState('')
  const [touched, setTouched] = useState(false)
  // Notes are written by an agent through the canvas tools, so they need both features.
  const notesOn = features.chat && features.mcpCanvasTools
  const [writeNotes, setWriteNotes] = useState(true)
  const [keepContext, setKeepContext] = useState(true)
  const valid = youtubeId(url) !== null
  const started = job.jobId !== null || job.running
  const busy = job.running && !job.failed

  const submit = () => {
    setTouched(true)
    if (!valid || !manifest || busy || !online) return
    void job.start(manifest.id, url.trim(), notesOn && writeNotes, keepContext)
  }

  const error = job.error ?? (touched && url && !valid ? NOT_YOUTUBE : null)
  return (
    <Dialog
      title="Import video"
      width={460}
      testId="import-dialog"
      // Esc and a click outside only hide the dialog; the job keeps running. Cancel stops it.
      onClose={() => job.close()}
      footer={
        <>
          <Button onClick={() => void job.cancel()} data-testid="import-cancel">
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={submit}
            disabled={busy || !online}
            title={online ? undefined : 'Needs internet'}
            data-testid="import-start"
          >
            Import
          </Button>
        </>
      }
    >
      <div className="ib-import">
        <label className={cx('ib-field', valid ? 'is-valid' : error && 'is-invalid')}>
          <Icon name="video" size={16} />
          <input
            aria-label="YouTube link"
            placeholder="Paste a YouTube link"
            value={url}
            disabled={busy}
            onChange={(e) => {
              setUrl(e.target.value)
              setTouched(false)
              useImport.setState({ error: null })
            }}
            onBlur={() => setTouched(true)}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
          />
          {valid && <Icon name="check" size={15} className="ib-field-ok" />}
        </label>
        {error && (
          <div className="ib-field-error" role="alert">
            {error}
          </div>
        )}
        <div className="ib-dialog-checks">
          {notesOn && (
            <Checkbox
              checked={writeNotes}
              disabled={busy}
              label="Write notes onto lined sheets"
              onChange={setWriteNotes}
            />
          )}
          <Checkbox
            checked={keepContext}
            disabled={busy}
            label="Keep context for chat questions"
            onChange={setKeepContext}
          />
        </div>
        {started && (
          <StepList
            steps={stepViews(job.steps, agentOf(manifest?.agent), job.withNotes)}
            onRetry={() => void job.retry()}
          />
        )}
      </div>
    </Dialog>
  )
}
