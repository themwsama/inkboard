import { createShapeId, type Editor, type TLShapeId } from 'tldraw'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { DOCUMENT_H, DOCUMENT_W } from '../app/constants'
import { DEFAULT_FEATURES } from '../features/flags'
import type { LinkRef } from '../ipc/types'
import type { DocumentShape } from '../shapes/document/types'
import type { SheetShape } from '../shapes/sheet/types'
import { useSettings } from '../state/settingsStore'
import { useUi } from '../state/uiStore'
import { useWorkspace } from '../state/workspaceStore'
import { headlessEditor } from '../test/headlessEditor'
import { paletteFromTokens } from './docx/palette'
import { readDocx } from './docx/read'
import { writeDocx } from './docx/write'
import { kindOfItem, placeItems } from './placeFiles'
import { refsInRecords } from './refs'
import { canEditAsSheets, canExportWord, editAsSheets, editedToast, exportWord, showPages } from './wordActions'

const core = vi.hoisted(() => ({
  linkSource: vi.fn(async (): Promise<Uint8Array> => new Uint8Array()),
  pickSavePath: vi.fn(async (name: string): Promise<string | null> => `/Users/you/Documents/${name}`),
  exportWrite: vi.fn(async () => undefined),
  logWrite: vi.fn(async () => undefined),
}))
vi.mock('../ipc/commands', () => ({ core }))

const ESSAY = {
  type: 'doc',
  content: [
    { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Essay draft' }] },
    {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Bold', marks: [{ type: 'bold' }] },
        { type: 'text', text: ' and plain.' },
      ],
    },
  ],
}

const link = (name: string, kind: LinkRef['kind']): LinkRef => ({
  linkId: `l_${kind === 'pdf' ? 'aaaa' : kind === 'docx' ? 'bbbb' : 'cccc'}`,
  kind,
  name,
  size: 1000,
  status: 'ok',
})

let editor: Editor

beforeEach(() => {
  editor = headlessEditor()
  useWorkspace.setState({ manifest: { id: 'w1', tabs: [] } as never })
  useSettings.setState({ features: { ...DEFAULT_FEATURES } })
  useUi.setState({ toasts: [] })
  vi.clearAllMocks()
})

afterEach(() => editor.dispose())

const shapesOf = (type: string) => editor.getCurrentPageShapes().filter((s) => s.type === type)
const toastTexts = () => useUi.getState().toasts.map((t) => t.text)

describe('placing documents', () => {
  test('PDF and Word files show their pages; other files stay file cards', () => {
    placeItems(
      editor,
      [{ link: link('slides.pdf', 'pdf') }, { link: link('essay.docx', 'docx') }, { link: link('data.zip', 'other') }],
      { x: 0, y: 0 },
    )
    const docs = shapesOf('document') as DocumentShape[]
    expect(docs.map((d) => d.props.kind)).toEqual(['pdf', 'docx'])
    expect(docs[0].props).toMatchObject({ w: DOCUMENT_W, h: DOCUMENT_H, mode: 'paged', page: 1 })
    expect(docs[0].props.ref).toEqual({ type: 'link', linkId: 'l_aaaa' })
    expect(shapesOf('filecard')).toHaveLength(1)
    editor.undo()
    expect(editor.getCurrentPageShapes()).toHaveLength(0)
  })

  test('a document is a file item for link_resolve', () => {
    const records = [{ typeName: 'shape', type: 'document', props: { ref: { type: 'link', linkId: 'l_dddd' } } }]
    expect(refsInRecords(records as never).linkIds).toEqual(['l_dddd'])
  })

  test('a document keeps a kind with pages; a card takes the badge of its file', () => {
    expect(kindOfItem('document', 'docx', 'pdf')).toBe('docx')
    expect(kindOfItem('document', 'other', 'docx')).toBe('docx')
    expect(kindOfItem('document', 'image', undefined)).toBe('pdf')
    expect(kindOfItem('filecard', 'image')).toBe('other')
    expect(kindOfItem('filecard', 'pdf')).toBe('pdf')
  })

  test('Show pages turns a PDF file card into its pages in one undo step', () => {
    const id = createShapeId()
    editor.createShape({
      id,
      type: 'filecard',
      x: 40,
      y: 60,
      props: { kind: 'pdf', name: 'old.pdf', ref: { type: 'link', linkId: 'l_eeee' }, size: 10 },
    })
    showPages(editor, id)
    const [doc] = shapesOf('document') as DocumentShape[]
    expect(doc).toMatchObject({ x: 40, y: 60, props: { kind: 'pdf', name: 'old.pdf' } })
    expect(shapesOf('filecard')).toHaveLength(0)
    editor.undo()
    expect(shapesOf('filecard')).toHaveLength(1)
    expect(shapesOf('document')).toHaveLength(0)
  })
})

describe('Word documents and sheets', () => {
  function placeWord(): TLShapeId {
    return placeItems(editor, [{ link: link('Essay draft.docx', 'docx') }], { x: 0, y: 0 })[0]
  }

  test('Edit as sheets is offered for Word documents only, while file import is on', () => {
    const [pdf, word] = placeItems(editor, [{ link: link('a.pdf', 'pdf') }, { link: link('b.docx', 'docx') }], {
      x: 0,
      y: 0,
    })
    expect(canEditAsSheets(editor, pdf)).toBe(false)
    expect(canEditAsSheets(editor, word)).toBe(true)
    useSettings.setState({ features: { ...DEFAULT_FEATURES, fileImport: false } })
    expect(canEditAsSheets(editor, word)).toBe(false)
  })

  test('Edit as sheets puts the text on a sheet to the right, as one undo step', async () => {
    core.linkSource.mockResolvedValueOnce(writeDocx(ESSAY, 'serif', paletteFromTokens()))
    const id = placeWord()
    await editAsSheets(editor, id)
    expect(core.linkSource).toHaveBeenCalledWith('w1', 'l_bbbb')
    const [sheet] = shapesOf('sheet') as SheetShape[]
    expect(sheet.x).toBeGreaterThan(editor.getShapePageBounds(id)!.maxX)
    expect(sheet.props).toMatchObject({ font: 'serif', index: 0, caption: 'From Essay draft.docx' })
    expect(sheet.props.doc.content?.[0]).toMatchObject({ type: 'heading', attrs: { level: 1 } })
    expect(toastTexts()).toEqual([editedToast('Essay draft.docx', null)])
    editor.undo()
    expect(shapesOf('sheet')).toHaveLength(0)
    expect(shapesOf('document')).toHaveLength(1)
  })

  test('a file that is not a Word document shows the error and adds nothing', async () => {
    core.linkSource.mockResolvedValueOnce(new TextEncoder().encode('not a zip'))
    await editAsSheets(editor, placeWord())
    expect(shapesOf('sheet')).toHaveLength(0)
    expect(toastTexts()).toEqual(["This file isn't a Word document"])
  })

  test('the toast names what Word had that sheets leave out', () => {
    expect(editedToast('a.docx', 'tables became paragraphs')).toBe(
      'Made sheets from a.docx · the original is unchanged · tables became paragraphs',
    )
  })

  test('Export as Word writes the chain, named after the Word file it came from', async () => {
    core.linkSource.mockResolvedValueOnce(writeDocx(ESSAY, 'serif', paletteFromTokens()))
    await editAsSheets(editor, placeWord())
    const [sheet] = shapesOf('sheet')
    expect(canExportWord(editor, sheet.id)).toBe(true)
    await exportWord(editor, sheet.id, 'Notes')
    expect(core.pickSavePath).toHaveBeenCalledWith('Essay draft.docx', 'docx')
    const [path, bytes] = core.exportWrite.mock.calls[0] as unknown as [string, Uint8Array]
    expect(path).toBe('/Users/you/Documents/Essay draft.docx')
    expect(readDocx(bytes, paletteFromTokens()).doc.content?.[0]).toMatchObject({ type: 'heading' })
    expect(toastTexts()).toContain('Exported Essay draft.docx')
  })

  test('Export as Word is off with export, and a cancelled save writes nothing', async () => {
    const id = createShapeId()
    editor.createShape({ id, type: 'sheet', x: 0, y: 0, props: { chainId: 'c_test', index: 0 } })
    core.pickSavePath.mockResolvedValueOnce(null)
    await exportWord(editor, id, 'Lecture 3')
    expect(core.pickSavePath).toHaveBeenCalledWith('Lecture 3.docx', 'docx')
    expect(core.exportWrite).not.toHaveBeenCalled()
    useSettings.setState({ features: { ...DEFAULT_FEATURES, export: false } })
    expect(canExportWord(editor, id)).toBe(false)
  })
})
