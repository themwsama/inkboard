import { describe, expect, test } from 'vitest'
import { flagState } from '../../features/flags'
import type { FileStatus } from '../types'
import { FakeLinks } from './fakeLinks'

const PNG = '/Users/you/Pictures/carnot.png'
const PDF = '/Users/you/Documents/lecture-slides.pdf'

function setup(isOn = true) {
  const events: { ws: string; status: FileStatus }[] = []
  const links = new FakeLinks(
    () => isOn,
    (ws, status) => events.push({ ws, status }),
  )
  return { links, events }
}

describe('FakeLinks', () => {
  test('links a file in place and reuses the link for the same file', () => {
    const { links } = setup()
    const a = links.linkAdd('w1', { sourcePath: PDF })
    expect(a).toMatchObject({
      kind: 'pdf',
      name: 'lecture-slides.pdf',
      status: 'ok',
      textPath: `assets/text/${a.linkId}.txt`,
    })
    expect(links.linkAdd('w1', { sourcePath: PDF }).linkId).toBe(a.linkId)
    expect(links.linkAdd('w2', { sourcePath: PDF }).linkId).not.toBe(undefined)
  })

  test('refuses adding files when fileImport is off', () => {
    expect(flagState('no-fileImport').features.fileImport).toBe(false)
    const { links } = setup(false)
    expect(() => links.linkAdd('w1', { sourcePath: PDF })).toThrow(
      expect.objectContaining({ code: 'feature_disabled' }),
    )
    expect(() => links.assetSave('w1', new Uint8Array([1]), 'a.png')).toThrow(
      expect.objectContaining({ code: 'feature_disabled' }),
    )
  })

  test('resolution reports a deleted file once, follows a moved one, and an unplugged drive is offline', () => {
    const { links, events } = setup()
    const { linkId } = links.linkAdd('w1', { sourcePath: PNG })
    links.deleteFile(PNG)
    expect(links.linkResolve('w1')[0].status).toBe('missing')
    links.linkResolve('w1')
    expect(events).toHaveLength(1)

    links.addFile('/Volumes/USB/a.png', { kind: 'image', size: 1 })
    const usb = links.linkAdd('w1', { sourcePath: '/Volumes/USB/a.png' })
    links.unplugged.add('/Volumes/USB')
    links.deleteFile('/Volumes/USB/a.png')
    expect(links.linkResolve('w1', [usb.linkId])[0].status).toBe('offline')

    links.addFile('/Users/you/x.pdf', { kind: 'pdf', size: 1 })
    const doc = links.linkAdd('w1', { sourcePath: '/Users/you/x.pdf' })
    links.moveFile('/Users/you/x.pdf', '/Users/you/y.pdf')
    expect(links.linkResolve('w1', [doc.linkId])[0]).toMatchObject({ status: 'ok', location: '~/y.pdf' })
    expect(linkId).toMatch(/^l_/)
  })

  test('relocate keeps the kind family', () => {
    const { links } = setup()
    const { linkId } = links.linkAdd('w1', { sourcePath: PNG })
    expect(() => links.linkRelocate('w1', linkId, PDF)).toThrow(
      expect.objectContaining({ message: 'Pick an image to replace this item' }),
    )
    expect(links.linkRelocate('w1', linkId, '/Users/you/Pictures/diagram.png').status).toBe('ok')
  })

  test('a carried record of a deleted file is stored as missing with its last known size', () => {
    const { links } = setup()
    const { linkId } = links.linkAdd('w1', { sourcePath: PDF })
    const [{ record }] = links.linkRecords('w1', [linkId])
    links.deleteFile(PDF)
    const pasted = links.linkAdd('w2', { record })
    expect(pasted).toMatchObject({ status: 'missing', size: 2_400_000 })
  })

  test('generated files are saved, copied between inkboards and reported when deleted', () => {
    const { links, events } = setup()
    const saved = links.assetSave('w1', new Uint8Array([137, 80]), 'shot.png')
    expect(saved.path).toMatch(/^assets\/pasted\/img-/)
    expect(links.assetCopy('w2', 'w1', saved.path).path).toBe(saved.path)
    links.deleteAsset('w1', saved.path)
    expect(events.at(-1)?.status).toEqual({ assetPath: saved.path, status: 'missing' })
    expect(links.linkResolve('w1', [], [saved.path])[0].status).toBe('missing')
  })
})
