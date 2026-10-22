import { beforeEach, describe, expect, test } from 'vitest'
import { imageHeight, addedToast } from './placeFiles'
import { entryOf, isGone, useLinkStatus } from './linkStatusStore'
import { parseRef, refOfSrc, refsInRecords, srcOfRef } from './refs'

describe('refs', () => {
  test('a linked and a generated src round-trip', () => {
    expect(refOfSrc('asset://link/l_3f2a')).toEqual({ type: 'link', linkId: 'l_3f2a' })
    expect(refOfSrc('asset://assets/pasted/img.png')).toEqual({ type: 'asset', path: 'assets/pasted/img.png' })
    expect(srcOfRef({ type: 'link', linkId: 'l_3f2a' })).toBe('asset://link/l_3f2a')
    expect(srcOfRef({ type: 'asset', path: 'assets/pasted/img.png' })).toBe('asset://assets/pasted/img.png')
  })

  test('other sources and forged ids are not file refs', () => {
    expect(refOfSrc('data:image/png;base64,AAAA')).toBeNull()
    expect(refOfSrc('https://example.com/a.png')).toBeNull()
    expect(refOfSrc('asset://link/../../etc/passwd')).toBeNull()
    expect(refOfSrc('asset://other/x.png')).toBeNull()
    expect(refOfSrc(null)).toBeNull()
  })

  test('a file card ref from a board file is checked', () => {
    expect(parseRef({ type: 'link', linkId: 'l_9c1e' })).toEqual({ type: 'link', linkId: 'l_9c1e' })
    expect(parseRef({ type: 'asset', path: 'assets/x.pdf' })).toEqual({ type: 'asset', path: 'assets/x.pdf' })
    expect(parseRef({ type: 'asset', path: '/etc/passwd' })).toBeNull()
    expect(parseRef({ type: 'link', linkId: 'L_BAD' })).toBeNull()
    expect(parseRef('l_9c1e')).toBeNull()
  })

  test('collects every link and generated file the records use, once', () => {
    const records = [
      { typeName: 'asset', type: 'image', props: { src: 'asset://link/l_aaaa' } },
      { typeName: 'asset', type: 'image', props: { src: 'asset://assets/pasted/a.png' } },
      { typeName: 'shape', type: 'filecard', props: { ref: { type: 'link', linkId: 'l_aaaa' } } },
      { typeName: 'shape', type: 'filecard', props: { ref: { type: 'link', linkId: 'l_bbbb' } } },
      { typeName: 'shape', type: 'geo', props: {} },
    ]
    expect(refsInRecords(records as never)).toEqual({
      linkIds: ['l_aaaa', 'l_bbbb'],
      assetPaths: ['assets/pasted/a.png'],
    })
  })
})

describe('linkStatusStore', () => {
  beforeEach(() => useLinkStatus.getState().reset('w1'))

  test('ignores statuses of another inkboard', () => {
    useLinkStatus.getState().apply('w2', [{ linkId: 'l_aaaa', status: 'missing' }])
    expect(useLinkStatus.getState().links).toEqual({})
  })

  test('a file that comes back gets a new version, so its picture is fetched again', () => {
    const { apply } = useLinkStatus.getState()
    apply('w1', [{ linkId: 'l_aaaa', status: 'ok', location: '~/a.png' }])
    apply('w1', [{ linkId: 'l_aaaa', status: 'missing' }])
    const gone = entryOf(useLinkStatus.getState(), { type: 'link', linkId: 'l_aaaa' })
    expect(isGone(gone)).toBe(true)
    expect(gone?.location).toBe('~/a.png')
    apply('w1', [{ linkId: 'l_aaaa', status: 'ok' }])
    const back = entryOf(useLinkStatus.getState(), { type: 'link', linkId: 'l_aaaa' })
    expect(back).toMatchObject({ status: 'ok', version: 1 })
  })

  test('a moved file gets a new version; an unchanged one does not', () => {
    const { apply } = useLinkStatus.getState()
    apply('w1', [{ linkId: 'l_aaaa', status: 'ok', location: '~/a.png' }])
    apply('w1', [{ linkId: 'l_aaaa', status: 'ok', location: '~/a.png' }])
    expect(useLinkStatus.getState().links.l_aaaa.version).toBe(0)
    apply('w1', [{ linkId: 'l_aaaa', status: 'ok', location: '~/b.png' }])
    expect(useLinkStatus.getState().links.l_aaaa.version).toBe(1)
  })

  test('offline counts as gone; an unknown file does not', () => {
    useLinkStatus.getState().apply('w1', [{ assetPath: 'assets/pasted/a.png', status: 'offline' }])
    expect(isGone(useLinkStatus.getState().assets['assets/pasted/a.png'])).toBe(true)
    expect(isGone(undefined)).toBe(false)
  })
})

describe('placement', () => {
  test('images are 240 wide at their natural ratio, 4:3 when unknown', () => {
    expect(imageHeight(1200, 800)).toBe(160)
    expect(imageHeight(800, 800)).toBe(240)
    expect(imageHeight()).toBe(180)
  })

  test('the toast counts files', () => {
    expect(addedToast(1)).toBe('Added 1 file · linked from their current location')
    expect(addedToast(3)).toBe('Added 3 files · linked from their current location')
  })
})
