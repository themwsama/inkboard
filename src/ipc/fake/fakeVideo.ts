// The fake core's video import (06): steps tick on timers instead of running yt-dlp. Video ids pick the
// documented failures: privateVid1 is restricted, noCaption01 has no captions, slowVideo01 never
// finishes its frames. Notes go through the same MCP path as a real agent's add_sheet.
import { youtubeId } from '../../importVideo/youtubeUrl'
import type { AppError, TabMeta, VideoProgressEvent, VideoRequest, VideoStarted, VideoStep } from '../types'

const STEP_MS = 60
const TITLE = 'Entropy explained'
const FRAMES_LABEL = '18 min → 36 frames'
export const NOTES_MARKDOWN = `# ${TITLE}\nYouTube · 18 min · notes by the fake agent\n## Key ideas\n- Entropy counts ==microstates==\n- Heat flows from hot to cold`

export interface FakeVideoHost {
  on(): boolean
  whisperOn(): boolean
  notesOn(): boolean
  emit(event: VideoProgressEvent): void
  createTab(workspaceId: string, title: string): Promise<TabMeta>
  hasTab(workspaceId: string, tabId: string): boolean
  writeNotes(workspaceId: string, tabId: string, markdown: string): Promise<void>
}

interface Job {
  id: string
  workspaceId: string
  videoId: string
  request: VideoRequest
  done: Set<VideoStep>
  timer: ReturnType<typeof setTimeout> | null
  cancelled: boolean
}

const disabled = (): AppError => ({ code: 'feature_disabled', message: 'YouTube import is turned off' })

export class FakeVideo {
  readonly imports: { workspaceId: string; request: VideoRequest }[] = []
  /** Test control: the next run of this step fails with this reason. */
  failNext: { step: VideoStep; reason: string } | null = null
  private jobs = new Map<string, Job>()
  private notesTabs = new Map<string, string>()
  private nextId = 1

  constructor(private host: FakeVideoHost) {}

  import(workspaceId: string, request: VideoRequest): VideoStarted {
    if (!this.host.on()) throw disabled()
    const videoId = youtubeId(request.url)
    if (!videoId) throw { code: 'invalid_input', message: 'Paste a YouTube link' } satisfies AppError
    this.imports.push({ workspaceId, request: structuredClone(request) })
    const job: Job = {
      id: `v_fake${this.nextId++}`,
      workspaceId,
      videoId,
      request: { ...request, writeNotes: request.writeNotes && this.host.notesOn() },
      done: new Set(),
      timer: null,
      cancelled: false,
    }
    this.jobs.set(job.id, job)
    this.event(job, null, 'queued')
    this.run(job)
    return { jobId: job.id, videoId }
  }

  retry(jobId: string): VideoStarted {
    if (!this.host.on()) throw disabled()
    const job = this.jobs.get(jobId)
    if (!job || job.timer) throw { code: 'not_found', message: "That import can't be retried" } satisfies AppError
    job.cancelled = false
    this.run(job)
    return { jobId: job.id, videoId: job.videoId }
  }

  cancel(jobId: string): void {
    if (!this.host.on()) throw disabled()
    const job = this.jobs.get(jobId)
    if (!job?.timer) throw { code: 'not_found', message: 'That import is not running' } satisfies AppError
    clearTimeout(job.timer)
    job.timer = null
    job.cancelled = true
    this.event(job, this.current(job), 'cancelled', 'Cancelled')
  }

  private event(
    job: Job,
    step: VideoStep | null,
    status: VideoProgressEvent['status'],
    detail = '',
    notesTabId?: string,
  ) {
    this.host.emit({
      jobId: job.id,
      workspaceId: job.workspaceId,
      videoId: job.videoId,
      step,
      status,
      detail,
      notesTabId,
    })
  }

  private steps(job: Job): VideoStep[] {
    return job.request.writeNotes ? ['meta', 'transcript', 'frames', 'notes'] : ['meta', 'transcript', 'frames']
  }

  private current(job: Job): VideoStep {
    return this.steps(job).find((s) => !job.done.has(s)) ?? 'frames'
  }

  /** Why a step fails for this video, if it does. */
  private failure(job: Job, step: VideoStep): string | null {
    if (this.failNext?.step === step) {
      const { reason } = this.failNext
      this.failNext = null
      return reason
    }
    if (step === 'meta' && job.videoId === 'privateVid1')
      return "This video can't be downloaded (private or restricted)"
    if (step === 'transcript' && job.videoId === 'noCaption01' && !this.host.whisperOn())
      return 'No captions, and speech-to-text is turned off'
    return null
  }

  private later(job: Job, then: () => void) {
    job.timer = setTimeout(() => {
      job.timer = null
      if (!job.cancelled) then()
    }, STEP_MS)
  }

  private run(job: Job) {
    const step = this.steps(job).find((s) => !job.done.has(s))
    if (!step) {
      const tab = job.request.writeNotes ? this.notesTabs.get(job.videoId) : undefined
      const message = tab ? 'Notes ready · context.md saved for chat' : 'Context saved for chat'
      return this.event(job, null, 'done', message, tab)
    }
    const detail =
      step === 'frames'
        ? FRAMES_LABEL
        : step === 'transcript' && job.videoId === 'noCaption01'
          ? 'Downloading the speech model (40 %)'
          : ''
    this.event(job, step, 'active', detail)
    job.timer = setTimeout(() => void this.finishStep(job, step), STEP_MS)
  }

  private async finishStep(job: Job, step: VideoStep) {
    job.timer = null
    if (job.cancelled) return
    const reason = this.failure(job, step)
    if (reason) return this.event(job, step, 'failed', reason)
    if (step === 'frames' && job.videoId === 'slowVideo01') {
      job.timer = setTimeout(() => {}, 60_000)
      return
    }
    if (step === 'notes') {
      try {
        await this.notes(job)
      } catch (e) {
        return this.event(job, step, 'failed', e instanceof Error ? e.message : String(e))
      }
    }
    job.done.add(step)
    this.event(job, step, 'done')
    this.later(job, () => this.run(job))
  }

  private async notes(job: Job) {
    let tabId = this.notesTabs.get(job.videoId)
    if (!tabId || !this.host.hasTab(job.workspaceId, tabId)) {
      tabId = (await this.host.createTab(job.workspaceId, `Video: ${TITLE}`)).id
      this.notesTabs.set(job.videoId, tabId)
    }
    await this.host.writeNotes(job.workspaceId, tabId, NOTES_MARKDOWN)
  }
}
