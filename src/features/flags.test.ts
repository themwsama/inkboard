import { describe, expect, test } from 'vitest'
import { FEATURES } from '../ipc/types'
import { DEFAULT_FEATURES, effectiveFeatures, FLAG_STATES, flagState } from './flags'

describe('effectiveFeatures', () => {
  test('every flag defaults to on', () => {
    expect(FEATURES.every((f) => DEFAULT_FEATURES[f])).toBe(true)
  })

  test('applies boolean overrides and ignores unknown keys and other values', () => {
    const set = effectiveFeatures(DEFAULT_FEATURES, { search: false, export: 'no', bogus: false })
    expect(set.search).toBe(false)
    expect(set.export).toBe(true)
    expect(Object.keys(set).sort()).toEqual([...FEATURES].sort())
  })

  test('chat off forces mcpCanvasTools off, youtubeImport off forces whisperFallback off', () => {
    const set = effectiveFeatures(DEFAULT_FEATURES, { chat: false, youtubeImport: false })
    expect(set.mcpCanvasTools).toBe(false)
    expect(set.whisperFallback).toBe(false)
    expect(set.fileImport).toBe(true)
  })

  test('a child can be off while its parent is on', () => {
    const set = effectiveFeatures(DEFAULT_FEATURES, { mcpCanvasTools: false })
    expect(set.chat).toBe(true)
    expect(set.mcpCanvasTools).toBe(false)
  })
})

describe('flag states', () => {
  test('there are nine: all on, all off and each flag off alone', () => {
    expect(FLAG_STATES.map((s) => s.name)).toEqual(['all-on', 'all-off', ...FEATURES.map((f) => `no-${f}`)])
  })

  test.each(FEATURES)('no-%s turns only that flag (and its children) off', (f) => {
    const { features } = flagState(`no-${f}`)
    const off = FEATURES.filter((x) => !features[x])
    expect(off).toContain(f)
    for (const x of off)
      expect([f, f === 'chat' && 'mcpCanvasTools', f === 'youtubeImport' && 'whisperFallback']).toContain(x)
  })

  test('an unknown name falls back to all on', () => {
    expect(flagState('nope').name).toBe('all-on')
    expect(flagState(null).name).toBe('all-on')
  })
})
