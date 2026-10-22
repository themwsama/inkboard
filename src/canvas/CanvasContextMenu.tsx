// Right-click on the board (01 §7): item menu, or Paste / Add lined sheet on empty canvas.
import { useEffect, useState } from 'react'
import { useEditor, useMenuClipboardEvents, type VecLike } from 'tldraw'
import { logError } from '../ipc/errors'
import { createSheetAt } from '../shapes/sheet/chain'
import { ContextMenu, type MenuEntry } from '../ui/ContextMenu'
import { bringSelectionToFront, deleteSelection, duplicateSelection, shapeAt } from './actions'

interface MenuState {
  screen: VecLike
  page: VecLike
  onItem: boolean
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
      setMenu({ screen: { x: e.clientX, y: e.clientY }, page, onItem: hit !== null })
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
  const items: MenuEntry[] = menu.onItem
    ? [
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
