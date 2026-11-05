import { PDFDocument } from 'pdf-lib'
import { beforeAll, describe, expect, test } from 'vitest'
import { flagState } from '../../features/flags'
import type { FileStatus } from '../types'
import { preloadFakeDocs } from './fakeDocs'
import { FakeLinks } from './fakeLinks'

const PNG = '/Users/you/Pictures/carnot.png'
const PDF = '/Users/you/Documents/lecture-slides.pdf'
const DOCX = '/Users/you/Documents/essay-draft.docx'

function setup(isOn = true, snapshots: () => unknown[] = () => []) {
  const events: { ws: string; status: FileStatus }[] = []
  const links = new FakeLinks(
    () => isOn,
    (ws, status) => events.push({ ws, status }),
    snapshots,
  )
  return { links, events }
}

const card = (id: string, linkId: string) => ({
  typeName: 'shape',
  id,
  type: 'document',
  props: { ref: { type: 'link', linkId } },
})

/** pdf-lib and the Word writer load once here, under the hook's longer budget, not inside a test. */
beforeAll(preloadFakeDocs, 60_000)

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

  test('cleanup forgets links no item uses, trashes their files, and refuses a changed scan', () => {
    let store: Record<string, unknown> = {}
    const { links } = setup(true, () => [{ store }])
    const kept = links.linkAdd('w1', { sourcePath: PDF })
    const gone = links.linkAdd('w1', { sourcePath: DOCX })
    const pasted = links.assetSave('w1', new Uint8Array([1, 2, 3]), 'a.png')
    store = { s1: card('s1', kept.linkId) }
    const scan = links.cleanupScan('w1')
    expect(scan.unusedLinks).toBe(1)
    expect(scan.files).toEqual([gone.textPath, pasted.path].sort())
    expect(scan.bytes).toBeGreaterThan(3)
    links.assetSave('w1', new Uint8Array([9]), 'b.png')
    expect(() => links.cleanupApply('w1', scan)).toThrow(expect.objectContaining({ code: 'conflict' }))
    expect(Object.keys(links.linksOf('w1'))).toHaveLength(2)
    const again = links.cleanupScan('w1')
    expect(links.cleanupApply('w1', again)).toEqual(again)
    expect(Object.keys(links.linksOf('w1'))).toEqual([kept.linkId])
    expect(links.trashed).toEqual(again.files)
    expect(links.cleanupScan('w1')).toEqual({ unusedLinks: 0, files: [], bytes: 0 })
  })

  test('cleanup needs file import', () => {
    const { links } = setup(false)
    expect(() => links.cleanupScan('w1')).toThrow(expect.objectContaining({ code: 'feature_disabled' }))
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
    expect(links.linkResolve('w1', [], [saved.path])[0].size).toBe(2)
    expect(links.assetCopy('w2', 'w1', saved.path).path).toBe(saved.path)
    links.deleteAsset('w1', saved.path)
    expect(events.at(-1)?.status).toEqual({ assetPath: saved.path, status: 'missing' })
    expect(links.linkResolve('w1', [], [saved.path])[0].status).toBe('missing')
  })

  test("serves a document's pages and a Word document's own bytes", async () => {
    const { links } = setup()
    const pdf = links.linkAdd('w1', { sourcePath: PDF })
    const doc = links.linkAdd('w1', { sourcePath: DOCX })
    const png = links.linkAdd('w1', { sourcePath: PNG })
    const pages = await links.linkPdf('w1', pdf.linkId)
    expect(new TextDecoder().decode(pages.slice(0, 5))).toBe('%PDF-')
    expect((await PDFDocument.load(await links.linkPdf('w1', doc.linkId))).getPageCount()).toBe(3)
    expect((await PDFDocument.load(pages)).getPage(0).getSize()).toEqual({ width: 792, height: 612 })
    const source = await links.linkSource('w1', doc.linkId)
    expect(Array.from(source.slice(0, 2))).toEqual([0x50, 0x4b])
    await expect(links.linkSource('w1', pdf.linkId)).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(links.linkPdf('w1', png.linkId)).rejects.toMatchObject({ code: 'not_found' })
    links.deleteFile(DOCX)
    await expect(links.linkSource('w1', doc.linkId)).rejects.toMatchObject({ code: 'not_found' })
    await expect(links.linkPdf('w1', doc.linkId)).rejects.toMatchObject({ code: 'not_found' })
  })

  test('serves no documents when fileImport is off', async () => {
    const { links } = setup(false)
    await expect(links.linkPdf('w1', 'l_1000')).rejects.toMatchObject({ code: 'feature_disabled' })
    await expect(links.linkSource('w1', 'l_1000')).rejects.toMatchObject({ code: 'feature_disabled' })
  })
})
