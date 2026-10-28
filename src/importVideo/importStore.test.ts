import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { VideoProgressEvent } from '../ipc/types'
import { applyProgress, pendingSteps, stepViews, useImport } from './importStore'

const event = (patch: Partial<VideoProgressEvent>): VideoProgressEvent => ({
  jobId: 'v_1',
  workspaceId: 'w',
  videoId: 'capCapCap01',
  step: 'meta',
  status: 'active',
  detail: '',
  ...patch,
})

describe('applyProgress and stepViews', () => {
  test('steps tick in order and the frames label carries the counts', () => {
    let steps = pendingSteps()
    steps = applyProgress(steps, event({ step: 'meta', status: 'done' }))
    steps = applyProgress(steps, event({ step: 'transcript', detail: 'Downloading the speech model (40 %)' }))
    steps = applyProgress(steps, event({ step: 'frames', detail: '18 min → 36 frames' }))
    const views = stepViews(steps, 'codex', true)
    expect(views.map((v) => [v.label, v.state, v.reason])).toEqual([
      ['Fetching title and chapters', 'done', undefined],
      ['Getting transcript', 'active', 'Downloading the speech model (40 %)'],
      ['Extracting keyframes (18 min → 36 frames)', 'active', undefined],
      ['Codex is writing notes', 'pending', undefined],
    ])
    expect(stepViews(steps, 'claude', false)).toHaveLength(3)
  })

  test('a later detail on the frames step keeps the label; a failure shows its reason', () => {
    let steps = applyProgress(pendingSteps(), event({ step: 'frames', detail: '1 min → 10 frames' }))
    steps = applyProgress(
      steps,
      event({ step: 'frames', detail: 'YouTube changed something. Updating the downloader…' }),
    )
    expect(stepViews(steps, 'claude', false)[2]).toEqual({
      label: 'Extracting keyframes',
      state: 'active',
      reason: 'YouTube changed something. Updating the downloader…',
    })
    steps = applyProgress(steps, event({ step: 'frames', status: 'failed', detail: 'ffmpeg failed' }))
    expect(stepViews(steps, 'claude', false)[2]).toMatchObject({ state: 'failed', reason: 'ffmpeg failed' })
    steps = applyProgress(steps, event({ step: 'frames', status: 'cancelled' }))
    expect(steps.frames.state).toBe('pending')
    expect(applyProgress(steps, event({ step: null, status: 'queued' }))).toBe(steps)
  })
})

describe('useImport', () => {
  beforeEach(() => {
    useImport.setState({ open: false, jobId: null, running: false, failed: false, error: null, steps: pendingSteps() })
  })

  test('events of the started job are applied, including ones that arrived before its id', async () => {
    const { core } = await import('../ipc/commands')
    let resolve!: (v: { jobId: string; videoId: string }) => void
    vi.spyOn(core, 'videoImport').mockReturnValue(new Promise((r) => (resolve = r)))
    useImport.getState().openDialog()
    const started = useImport.getState().start('w', 'https://youtu.be/capCapCap01', true, true)
    useImport.getState().apply(event({ step: 'meta', status: 'active' }))
    useImport.getState().apply(event({ jobId: 'other', step: 'meta', status: 'done' }))
    resolve({ jobId: 'v_1', videoId: 'capCapCap01' })
    await started
    expect(useImport.getState().steps.meta.state).toBe('active')
    useImport.getState().apply(event({ step: 'meta', status: 'failed', detail: 'nope' }))
    expect(useImport.getState()).toMatchObject({ running: false, failed: true })
    vi.spyOn(core, 'videoRetry').mockResolvedValue({ jobId: 'v_1', videoId: 'capCapCap01' })
    await useImport.getState().retry()
    expect(useImport.getState()).toMatchObject({ running: true, failed: false })
    useImport.getState().apply(event({ step: null, status: 'done', detail: 'Context saved for chat' }))
    expect(useImport.getState()).toMatchObject({ running: false, open: false })
  })

  test('a refused request shows its message; cancel stops a running job', async () => {
    const { core } = await import('../ipc/commands')
    vi.spyOn(core, 'videoImport').mockRejectedValueOnce({ code: 'invalid_input', message: 'Paste a YouTube link' })
    await useImport.getState().start('w', 'x', false, true)
    expect(useImport.getState()).toMatchObject({ running: false, error: 'Paste a YouTube link' })
    const cancel = vi.spyOn(core, 'videoCancel').mockResolvedValue()
    useImport.setState({ jobId: 'v_2', running: true, open: true })
    await useImport.getState().cancel()
    expect(cancel).toHaveBeenCalledWith('v_2')
    expect(useImport.getState().open).toBe(false)
    useImport.getState().openDialog()
    expect(useImport.getState().open).toBe(true)
  })
})
