import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { VideoProgressEvent } from '../types'
import { FakeVideo, type FakeVideoHost } from './fakeVideo'

function setup(patch: Partial<FakeVideoHost> = {}) {
  const events: VideoProgressEvent[] = []
  const notes: string[] = []
  const host: FakeVideoHost = {
    on: () => true,
    whisperOn: () => true,
    notesOn: () => true,
    emit: (e) => events.push(e),
    createTab: async (_, title) => ({ id: 't_notes', title, file: 'tabs/video.board.json' }),
    hasTab: () => true,
    writeNotes: async (_, tabId) => void notes.push(tabId),
    ...patch,
  }
  return { video: new FakeVideo(host), events, notes }
}

const flush = () => vi.runAllTimersAsync()

describe('FakeVideo', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  test('runs every step, writes notes on a new tab and ends with its id', async () => {
    const { video, events, notes } = setup()
    const { jobId } = video.import('w', { url: 'https://youtu.be/capCapCap01', writeNotes: true, keepContext: true })
    await flush()
    expect(notes).toEqual(['t_notes'])
    expect(events.at(-1)).toMatchObject({ jobId, step: null, status: 'done', notesTabId: 't_notes' })
    expect(events.filter((e) => e.status === 'done' && e.step).map((e) => e.step)).toEqual([
      'meta',
      'transcript',
      'frames',
      'notes',
    ])
  })

  test('documented failures, retry, cancel and the feature gate', async () => {
    const { video, events } = setup({ whisperOn: () => false, notesOn: () => false })
    const job = video.import('w', { url: 'youtu.be/noCaption01', writeNotes: true, keepContext: true }).jobId
    await flush()
    expect(events.at(-1)).toMatchObject({ step: 'transcript', status: 'failed' })
    video.failNext = { step: 'meta', reason: 'x' }
    expect(() => video.retry('nope')).toThrow()
    const slow = video.import('w', { url: 'youtu.be/slowVideo01', writeNotes: false, keepContext: true }).jobId
    await vi.advanceTimersByTimeAsync(1000)
    expect(events.filter((e) => e.jobId === slow).at(-1)).toMatchObject({ step: 'meta', status: 'failed' })
    video.retry(slow)
    await vi.advanceTimersByTimeAsync(1000)
    video.cancel(slow)
    expect(events.at(-1)).toMatchObject({ jobId: slow, step: 'frames', status: 'cancelled' })
    expect(() => video.cancel(slow)).toThrow()
    expect(job).toMatch(/^v_fake/)
    expect(() => video.import('w', { url: 'https://vimeo.com/1', writeNotes: false, keepContext: true })).toThrow()
    const off = setup({ on: () => false }).video
    expect(() => off.import('w', { url: 'youtu.be/capCapCap01', writeNotes: false, keepContext: true })).toThrow()
    expect(() => off.retry('v')).toThrow()
    expect(() => off.cancel('v')).toThrow()
  })
})
