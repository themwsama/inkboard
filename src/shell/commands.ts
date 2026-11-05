// App commands shared by keys (shortcuts.ts) and the native menu (menu-action events, 01 §14).
import type { Editor as TipTapEditor } from '@tiptap/core'
import { activeEditor } from '../canvas/activeEditor'
import { deleteSelection, duplicateSelection, zoomIn, zoomOut, zoomReset } from '../canvas/actions'
import { exportPdf, exportPng, hasContent } from '../canvas/export'
import { core } from '../ipc/commands'
import { errorMessage, logError } from '../ipc/errors'
import { stepFontPx } from '../richtext/fontSize'
import { highlightVar } from '../richtext/extensions'
import { useImport } from '../importVideo/importStore'
import { useSearch } from '../search/searchStore'
import { useSettings } from '../state/settingsStore'
import { useUi } from '../state/uiStore'
import { activeTab, useWorkspace } from '../state/workspaceStore'

const fail = (context: string) => (e: unknown) => {
  logError(context, e)
  useUi.getState().toast(errorMessage(e), 'close')
}

function richText(): TipTapEditor | null {
  return (activeEditor()?.getRichTextEditor() as TipTapEditor | null | undefined) ?? null
}

const FORMAT: Record<string, (tt: TipTapEditor) => unknown> = {
  'format-bold': (tt) => tt.chain().focus().toggleBold().run(),
  'format-italic': (tt) => tt.chain().focus().toggleItalic().run(),
  'format-underline': (tt) => tt.chain().focus().toggleUnderline().run(),
  'format-strike': (tt) => tt.chain().focus().toggleStrike().run(),
  'format-highlight': (tt) =>
    tt
      .chain()
      .focus()
      .toggleHighlight({ color: highlightVar('yellow') })
      .run(),
  'format-bigger': (tt) => stepFontPx(tt, 1),
  'format-smaller': (tt) => stepFontPx(tt, -1),
  'format-bullets': (tt) => tt.chain().focus().toggleBulletList().run(),
  'format-numbers': (tt) => tt.chain().focus().toggleOrderedList().run(),
  'format-checklist': (tt) => tt.chain().focus().toggleTaskList().run(),
}

/** An export is running (its save dialog or its render); a repeated shortcut waits for it. */
let exporting = false

async function runExport(kind: 'pdf' | 'png') {
  const editor = activeEditor()
  const title = activeTab(useWorkspace.getState())?.title ?? 'Untitled'
  if (!editor || !useSettings.getState().features.export || exporting) return
  if (!hasContent(editor)) return useUi.getState().toast('Nothing to export', 'close')
  exporting = true
  try {
    const path = await (kind === 'pdf' ? exportPdf(editor, title) : exportPng(editor, title))
    if (path) useUi.getState().toast(`Exported ${path.split('/').pop()}`)
  } finally {
    exporting = false
  }
}

/** Moves the active tab one place up or down the list; focus stays on the tab if it was there. */
function moveActiveTab(delta: -1 | 1) {
  const { manifest, activeTabId } = useWorkspace.getState()
  const from = manifest?.tabs.findIndex((t) => t.id === activeTabId) ?? -1
  const to = from + delta
  if (!manifest || from < 0 || to < 0 || to >= manifest.tabs.length) return
  const hadFocus = !!document.activeElement?.closest('[role="tab"]')
  useWorkspace
    .getState()
    .moveTab(manifest.tabs[from].id, to)
    .catch(fail('move tab'))
    .finally(() => {
      // Moving the row in the DOM drops its focus.
      if (hadFocus && activeTabId)
        requestAnimationFrame(() => {
          if (document.activeElement === document.body)
            document.querySelector<HTMLElement>(`[role="tab"][data-tab-id="${activeTabId}"]`)?.focus()
        })
    })
}

const COMMANDS: Record<string, () => void> = {
  settings: () => useUi.getState().openSettings(),
  'new-inkboard': () => useUi.getState().setNewInkboardOpen(true),
  'move-tab-up': () => moveActiveTab(-1),
  'move-tab-down': () => moveActiveTab(1),
  'new-tab': () => void useWorkspace.getState().createTab().catch(fail('new tab')),
  'open-inkboard': () => useUi.getState().setSwitcherOpen(true),
  reveal: () => {
    const { manifest, activeTabId } = useWorkspace.getState()
    if (manifest) core.revealInFinder(manifest.id, activeTabId ?? undefined).catch(fail('reveal in Finder'))
  },
  'export-pdf': () => void runExport('pdf').catch(fail('export PDF')),
  'export-png': () => void runExport('png').catch(fail('export PNG')),
  'toggle-sidebar': () => useUi.getState().toggleSidebar(),
  'toggle-chat': () => {
    if (useSettings.getState().features.chat) useUi.getState().setChatOpen(!useUi.getState().chatOpen)
  },
  'zoom-in': () => withEditor(zoomIn),
  'zoom-out': () => withEditor(zoomOut),
  'zoom-reset': () => withEditor(zoomReset),
  'show-tour': () => useUi.getState().setTourOpen(true),
  find: () => {
    if (useSettings.getState().features.search && activeEditor()) useSearch.getState().openFind()
  },
  'find-in-inkboard': () => {
    if (useSettings.getState().features.search && useWorkspace.getState().manifest) useSearch.getState().openPanel()
  },
  'import-video': () => {
    if (useSettings.getState().features.youtubeImport && useWorkspace.getState().manifest)
      useImport.getState().openDialog()
  },
  undo: () => withEditor((e) => e.undo()),
  redo: () => withEditor((e) => e.redo()),
  duplicate: () => withEditor(duplicateSelection),
  delete: () => withEditor(deleteSelection),
}

/** File → Open Recent entries arrive as `recent:<inkboard id>`; they open like a pick in the switcher. */
const RECENT_PREFIX = 'recent:'

function openRecent(id: string) {
  if (id === useWorkspace.getState().manifest?.id) return
  void useWorkspace.getState().open(id).catch(fail('open recent inkboard'))
}

function withEditor(run: (editor: NonNullable<ReturnType<typeof activeEditor>>) => void) {
  const editor = activeEditor()
  if (editor) run(editor)
}

/** Ids the keyboard just handled; the menu event that follows the same key is dropped. */
const MENU_DEDUPE_MS = 300
const handledAt = new Map<string, number>()

export function runCommand(id: string, from: 'key' | 'menu' = 'key'): boolean {
  const now = performance.now()
  if (from === 'menu' && now - (handledAt.get(id) ?? -Infinity) < MENU_DEDUPE_MS) return true
  if (from === 'key') handledAt.set(id, now)
  if (id.startsWith(RECENT_PREFIX)) {
    openRecent(id.slice(RECENT_PREFIX.length))
    return true
  }
  const format = FORMAT[id]
  if (format) {
    const tt = richText()
    if (tt) format(tt)
    return !!tt
  }
  const command = COMMANDS[id]
  if (!command) return false
  command()
  return true
}
