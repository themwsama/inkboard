// Right-click on the board (01 §7): item menu, or Paste / Add lined sheet on empty canvas.
import { useEffect, useState } from 'react'
import { useEditor, useMenuClipboardEvents, type TLShapeId, type VecLike } from 'tldraw'
import { locateFile, openFile, removeItem } from '../files/fileActions'
import { entryOf, isGone, useLinkStatus } from '../files/linkStatusStore'
import { refOfShape } from '../files/refs'
import { canEditAsSheets, canExportWord, canShowPages, editAsSheets, exportWord, showPages } from '../files/wordActions'
import { logError } from '../ipc/errors'
import { createSheetAt } from '../shapes/sheet/chain'
import { activeTab, useWorkspace } from '../state/workspaceStore'
import { ContextMenu, type MenuEntry } from '../ui/ContextMenu'
import { bringSelectionToFront, deleteSelection, duplicateSelection, shapeAt } from './actions'

interface MenuState {
  screen: VecLike
  page: VecLike
  item: TLShapeId | null
}

export function CanvasContextMenu({ sheetKey }: { sheetKey: string }) {
  const editor = useEditor()
  const clipboard = useMenuClipboardEvents()
  const [menu, setMenu] = useState<MenuState | null>(null)

  useEffect(() => {
    const container = editor.getContainer()
    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault()
      if (editor.getEditingShapeId()) return // inside text the editor's own menu is not shown either
      const page = editor.screenToPage({ x: e.clientX, y: e.clientY })
      const hit = shapeAt(editor, page)
      if (hit && !editor.getSelectedShapeIds().includes(hit)) editor.select(hit)
      if (!hit) editor.selectNone()
      setMenu({ screen: { x: e.clientX, y: e.clientY }, page, item: hit })
    }
    container.addEventListener('contextmenu', onContextMenu)
    return () => container.removeEventListener('contextmenu', onContextMenu)
  }, [editor])

  if (!menu) return null

  const pasteHere = async () => {
    try {
      const items = await navigator.clipboard.read()
      await clipboard.paste(items, 'context-menu', menu.page)
    } catch (e) {
      logError('paste from the context menu', e)
    }
  }
  const pasteItem: MenuEntry = { label: 'Paste here', keyHint: '⌘V', testId: 'ctx-paste', onSelect: pasteHere }
  const sheetItem: MenuEntry = {
    label: 'Add lined sheet here',
    keyHint: sheetKey.toUpperCase(),
    icon: 'sheet',
    testId: 'ctx-add-sheet',
    onSelect: () => createSheetAt(editor, menu.page),
  }
  const items: MenuEntry[] = menu.item
    ? [
        ...fileEntries(editor, menu.item),
        ...sheetEntries(editor, menu.item),
        {
          label: 'Copy',
          keyHint: '⌘C',
          icon: 'copy',
          testId: 'ctx-copy',
          onSelect: () => clipboard.copy('context-menu'),
        },
        { label: 'Cut', keyHint: '⌘X', testId: 'ctx-cut', onSelect: () => clipboard.cut('context-menu') },
        pasteItem,
        '-',
        sheetItem,
        { label: 'Duplicate', keyHint: '⌘D', testId: 'ctx-duplicate', onSelect: () => duplicateSelection(editor) },
        { label: 'Bring to front', testId: 'ctx-front', onSelect: () => bringSelectionToFront(editor) },
        '-',
        {
          label: 'Delete',
          keyHint: '⌫',
          icon: 'trash',
          danger: true,
          testId: 'ctx-delete',
          onSelect: () => deleteSelection(editor),
        },
      ]
    : [pasteItem, sheetItem]

  return <ContextMenu x={menu.screen.x} y={menu.screen.y} items={items} label="Board" onClose={() => setMenu(null)} />
}

/** Open for a file item; Locate… and Remove when its file is gone (04 §11). */
function fileEntries(editor: ReturnType<typeof useEditor>, id: TLShapeId): MenuEntry[] {
  const shape = editor.getShape(id)
  const ref = shape ? refOfShape(editor, shape) : null
  if (!ref) return []
  if (isGone(entryOf(useLinkStatus.getState(), ref))) {
    return [
      { label: 'Locate…', icon: 'locate', testId: 'ctx-locate', onSelect: () => void locateFile(editor, id) },
      { label: 'Remove', testId: 'ctx-remove', onSelect: () => removeItem(editor, id) },
      '-',
    ]
  }
  const word: MenuEntry[] = canEditAsSheets(editor, id)
    ? [
        {
          label: 'Edit as sheets',
          icon: 'sheet',
          testId: 'ctx-edit-sheets',
          onSelect: () => void editAsSheets(editor, id),
        },
      ]
    : []
  const pages: MenuEntry[] = canShowPages(editor, id)
    ? [{ label: 'Show pages', icon: 'page', testId: 'ctx-show-pages', onSelect: () => showPages(editor, id) }]
    : []
  return [{ label: 'Open', testId: 'ctx-open', onSelect: () => void openFile(ref) }, ...word, ...pages, '-']
}

/** Export as Word… on any sheet of a chain (07 §7), when export is on. */
function sheetEntries(editor: ReturnType<typeof useEditor>, id: TLShapeId): MenuEntry[] {
  if (!canExportWord(editor, id)) return []
  const title = activeTab(useWorkspace.getState())?.title ?? 'Untitled'
  return [
    { label: 'Export as Word…', testId: 'ctx-export-word', onSelect: () => void exportWord(editor, id, title) },
    '-',
  ]
}
