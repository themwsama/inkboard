import { afterEach, expect, test, vi } from 'vitest'
import { headlessEditor } from '../test/headlessEditor'

const pickSavePath = vi.fn()
const exportWrite = vi.fn()
vi.mock('../ipc/commands', () => ({
  core: {
    pickSavePath: (...a: unknown[]) => pickSavePath(...a),
    exportWrite: (...a: unknown[]) => exportWrite(...a),
  },
}))

const { exportPdf, hasContent } = await import('./export')

afterEach(() => {
  pickSavePath.mockReset()
  exportWrite.mockReset()
})

test('an empty tab has nothing to export and shows no save dialog', async () => {
  const editor = headlessEditor()
  expect(hasContent(editor)).toBe(false)
  expect(await exportPdf(editor, 'Empty')).toBeNull()
  expect(pickSavePath).not.toHaveBeenCalled()
  editor.dispose()
})

test('the save path is asked before anything is rendered, and cancelling renders nothing', async () => {
  const editor = headlessEditor()
  editor.createShape({ type: 'geo', x: 0, y: 0 })
  const toImage = vi.spyOn(editor, 'toImage')
  pickSavePath.mockResolvedValue(null)
  expect(await exportPdf(editor, 'Notes')).toBeNull()
  expect(pickSavePath).toHaveBeenCalledWith('Notes.pdf', 'pdf')
  expect(toImage).not.toHaveBeenCalled()
  editor.dispose()
})

test('an editor disposed while the save dialog is open writes nothing', async () => {
  const editor = headlessEditor()
  editor.createShape({ type: 'geo', x: 0, y: 0 })
  pickSavePath.mockImplementation(async () => {
    editor.dispose()
    return '/tmp/Notes.pdf'
  })
  expect(await exportPdf(editor, 'Notes')).toBeNull()
  expect(exportWrite).not.toHaveBeenCalled()
})
