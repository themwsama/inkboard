// The import dialog's state (01 §11): the job it started, and each step as `video-progress` reports it.
import { create } from 'zustand'
import { core } from '../ipc/commands'
import { errorMessage } from '../ipc/errors'
import type { AgentId, VideoProgressEvent, VideoStep } from '../ipc/types'
import type { StepView } from '../ui/StepList'

export const STEPS: VideoStep[] = ['meta', 'transcript', 'frames', 'notes']
const AGENT_LABELS: Record<AgentId, string> = { claude: 'Claude Code', codex: 'Codex' }

export interface StepState {
  state: StepView['state']
  detail?: string
}
export type Steps = Record<VideoStep, StepState>

export const pendingSteps = (): Steps => ({
  meta: { state: 'pending' },
  transcript: { state: 'pending' },
  frames: { state: 'pending' },
  notes: { state: 'pending' },
})

/** The steps after one event. A cancelled step goes back to pending; finished ones stay done. */
export function applyProgress(steps: Steps, event: VideoProgressEvent): Steps {
  if (!event.step) return steps
  const step = steps[event.step]
  switch (event.status) {
    case 'active':
      // The frames step's first detail is its "N min → M frames" label; later ones are progress.
      return { ...steps, [event.step]: { state: 'active', detail: event.detail || step.detail } }
    case 'done':
      return { ...steps, [event.step]: { state: 'done', detail: step.detail } }
    case 'failed':
      return { ...steps, [event.step]: { state: 'failed', detail: event.detail } }
    case 'cancelled':
      return { ...steps, [event.step]: { state: 'pending', detail: step.detail } }
    default:
      return steps
  }
}

const FRAMES_LABEL = /^\d+ min → \d+ frames$/

/** The step list's rows, in the required wording. The notes row shows only when notes are written. */
export function stepViews(steps: Steps, agent: AgentId, withNotes: boolean): StepView[] {
  const frames = steps.frames.detail && FRAMES_LABEL.test(steps.frames.detail) ? steps.frames.detail : null
  const rows: [VideoStep, string][] = [
    ['meta', 'Fetching title and chapters'],
    ['transcript', 'Getting transcript'],
    ['frames', frames ? `Extracting keyframes (${frames})` : 'Extracting keyframes'],
    ['notes', `${AGENT_LABELS[agent]} is writing notes`],
  ]
  return rows
    .filter(([key]) => withNotes || key !== 'notes')
    .map(([key, label]) => {
      const { state, detail } = steps[key]
      const reason = state === 'failed' || (state === 'active' && detail && detail !== frames) ? detail : undefined
      return { label, state, reason }
    })
}

interface ImportState {
  open: boolean
  jobId: string | null
  workspaceId: string | null
  /** True from Import until the job ends (done, failed or cancelled). */
  running: boolean
  failed: boolean
  withNotes: boolean
  steps: Steps
  /** A request the core refused, shown under the URL field. */
  error: string | null
  openDialog(): void
  close(): void
  start(workspaceId: string, url: string, writeNotes: boolean, keepContext: boolean): Promise<void>
  retry(): Promise<void>
  cancel(): Promise<void>
  apply(event: VideoProgressEvent): void
}

/** Events that arrived before `video_import` returned their job's id. */
let early: VideoProgressEvent[] = []

export const useImport = create<ImportState>((set, get) => ({
  open: false,
  jobId: null,
  workspaceId: null,
  running: false,
  failed: false,
  withNotes: false,
  steps: pendingSteps(),
  error: null,
  openDialog: () => {
    if (!get().running) set({ open: true, error: null, failed: false, jobId: null, steps: pendingSteps() })
    else set({ open: true })
  },
  close: () => set({ open: false }),
  async start(workspaceId, url, writeNotes, keepContext) {
    set({ error: null, failed: false, steps: pendingSteps(), withNotes: writeNotes, workspaceId, running: true })
    try {
      const { jobId } = await core.videoImport(workspaceId, { url, writeNotes, keepContext })
      set({ jobId })
      const buffered = early.filter((event) => event.jobId === jobId)
      early = []
      buffered.forEach(get().apply)
    } catch (e) {
      early = []
      set({ running: false, error: errorMessage(e) })
    }
  },
  async retry() {
    const jobId = get().jobId
    if (!jobId) return
    set({ failed: false, running: true })
    try {
      await core.videoRetry(jobId)
    } catch (e) {
      set({ running: false, failed: true, error: errorMessage(e) })
    }
  },
  async cancel() {
    const { jobId, running } = get()
    set({ open: false })
    if (jobId && running) await core.videoCancel(jobId).catch(() => {})
  },
  apply(event) {
    const { jobId, running } = get()
    if (!jobId && running) early.push(event)
    if (!jobId || event.jobId !== jobId) return
    const steps = applyProgress(get().steps, event)
    if (event.status === 'failed') set({ steps, running: false, failed: true })
    else if (event.status === 'cancelled') set({ steps, running: false })
    else if (event.status === 'done' && !event.step) set({ steps, running: false, open: false })
    else set({ steps })
  },
}))
