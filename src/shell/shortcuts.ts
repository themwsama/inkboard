// App-level keys (01 §5, §6, §4, §14). tldraw keeps only undo, redo, duplicate, select-all and delete.
import { activeEditor } from '../canvas/activeEditor'
import { setInk } from '../canvas/actions'
import { INKS } from '../canvas/palette'
import { MAX_TABS_WITH_SHORTCUT } from '../app/constants'
import { useImport } from '../importVideo/importStore'
import { useSearch } from '../search/searchStore'
import { useUi } from '../state/uiStore'
import { useWorkspace } from '../state/workspaceStore'
import { runCommand } from './commands'

function isTextTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  return (
    !!el && (el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')
  )
}

const isModalOpen = () => {
  const ui = useUi.getState()
  return !!(
    ui.settingsSection ||
    ui.newInkboardOpen ||
    ui.confirm ||
    useImport.getState().open ||
    useSearch.getState().panelOpen
  )
}

/** ⌘-combos to command ids; keys are `e.key` lower-cased with ⇧ as a `shift+` prefix. */
const MOD_KEYS: Record<string, string> = {
  ',': 'settings',
  t: 'new-tab',
  'shift+n': 'new-inkboard',
  o: 'open-inkboard',
  'shift+r': 'reveal',
  'shift+i': 'import-video',
  f: 'find',
  'shift+f': 'find-in-inkboard',
  '\\': 'toggle-sidebar',
  j: 'toggle-chat',
  '=': 'zoom-in',
  '+': 'zoom-in',
  'shift+=': 'zoom-in',
  'shift++': 'zoom-in',
  '-': 'zoom-out',
  '0': 'zoom-reset',
}

function onKeyDown(e: KeyboardEvent) {
  // Keys the text editor or a dialog already handled win (e.g. ⌘\ clears formatting in text).
  if (e.defaultPrevented || e.isComposing) return
  if (e.ctrlKey && !e.metaKey && e.key === 'Tab') {
    e.preventDefault()
    useWorkspace.getState().stepTab(e.shiftKey ? -1 : 1)
    return
  }
  if (e.metaKey && e.altKey && !e.ctrlKey && !e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
    if (isTextTarget(e.target) || isModalOpen()) return
    e.preventDefault()
    runCommand(e.key === 'ArrowUp' ? 'move-tab-up' : 'move-tab-down')
    return
  }
  if (e.metaKey && !e.ctrlKey && !e.altKey) return onModKey(e)
  if (e.metaKey || e.ctrlKey || e.altKey || isTextTarget(e.target) || isModalOpen()) return
  const ink = INKS[Number(e.key) - 1]
  const editor = activeEditor()
  if (ink && editor && !editor.getEditingShapeId()) {
    e.preventDefault()
    setInk(editor, ink)
  }
}

function onModKey(e: KeyboardEvent) {
  const key = e.key.toLowerCase()
  const n = Number(key)
  if (!e.shiftKey && n >= 1 && n <= MAX_TABS_WITH_SHORTCUT) {
    const tab = useWorkspace.getState().manifest?.tabs[n - 1]
    e.preventDefault()
    if (tab) useWorkspace.getState().switchTab(tab.id)
    return
  }
  // Inside a sheet TipTap history is off, so ⌘Z / ⌘⇧Z go to tldraw (04 §8).
  const editor = activeEditor()
  if (key === 'z' && editor?.getEditingShapeId()) {
    e.preventDefault()
    runCommand(e.shiftKey ? 'redo' : 'undo')
    return
  }
  const id = MOD_KEYS[e.shiftKey ? `shift+${key}` : key]
  if (!id || (isModalOpen() && id !== 'settings')) return
  e.preventDefault()
  runCommand(id)
}

export function installShortcuts(): () => void {
  window.addEventListener('keydown', onKeyDown)
  return () => window.removeEventListener('keydown', onKeyDown)
}
