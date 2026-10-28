import { useEffect, useState } from 'react'
import { CanvasHost } from './canvas/CanvasHost'
import { ChatPanel } from './chat/ChatPanel'
import { ChatReopenButton } from './chat/ChatReopenButton'
import { useChat } from './chat/chatStore'
import { DEFAULT_KEYMAP } from './canvas/keymap'
import { externalChange } from './canvas/storeCache'
import { useLinkStatus } from './files/linkStatusStore'
import { resolveOpenTabs } from './files/resolveFiles'
import { events } from './ipc/commands'
import { core } from './ipc/commands'
import { applyCanvasCall } from './mcp/mutate'
import { finishImport } from './importVideo/finish'
import { ImportDialog } from './importVideo/ImportDialog'
import { useImport } from './importVideo/importStore'
import { SearchPanel } from './search/SearchPanel'
import { useSearch } from './search/searchStore'
import { errorMessage, logError } from './ipc/errors'
import { NewInkboardDialog } from './shell/NewInkboardDialog'
import { RootPicker } from './shell/RootPicker'
import { SettingsModal } from './shell/settings/SettingsModal'
import { Sidebar } from './shell/Sidebar'
import { TitleBar } from './shell/TitleBar'
import { runCommand } from './shell/commands'
import { installShortcuts } from './shell/shortcuts'
import { startApp } from './shell/startup'
import { useSettings } from './state/settingsStore'
import { useUi } from './state/uiStore'
import { activeTab, useWorkspace } from './state/workspaceStore'
import { Tour } from './tour/Tour'
import { ConfirmDialog } from './ui/ConfirmDialog'
import { Toasts } from './ui/Toasts'
import { cx } from './ui/cx'

type Boot = { status: 'loading' } | { status: 'ready' } | { status: 'error'; message: string }

function useCoreEvents() {
  useEffect(() => {
    const subscriptions = [
      events.listen('menu-action', ({ id }) => {
        if (!runCommand(id, 'menu')) logError('menu', `unknown menu action ${id}`)
      }),
      events.listen('board-changed', ({ workspaceId, tabId }) => {
        externalChange(workspaceId, tabId).then(
          (merged) => merged && useUi.getState().toast('Updated from disk'),
          (e) => logError('reload tab from disk', e),
        )
      }),
      events.listen('chat-delta', (delta) => useChat.getState().apply(delta)),
      events.listen('mcp-call', (call) => {
        void applyCanvasCall(call)
          .then(
            (value) => core.mcpReply(call.id, value),
            (error) => core.mcpReply(call.id, { error: errorMessage(error) }),
          )
          .catch((error) => logError('MCP reply', error))
      }),
      events.listen('video-progress', (event) => {
        const mine = useImport.getState().jobId === event.jobId
        useImport.getState().apply(event)
        if (event.status === 'done' && !event.step && (mine || event.notesTabId)) void finishImport(event)
      }),
      events.listen('link-status-changed', (event) => useLinkStatus.getState().apply(event.workspaceId, [event])),
      events.listen('workspace-changed', ({ workspaceId }) => {
        if (useWorkspace.getState().manifest?.id !== workspaceId) return
        useWorkspace
          .getState()
          .reloadManifest()
          .catch((e) => logError('reload inkboard', e))
      }),
    ]
    // A file that came back (a drive reconnected, restored from the Trash) recovers on focus (07 §3).
    const onFocus = () => {
      const id = useWorkspace.getState().manifest?.id
      if (id) void resolveOpenTabs(id)
    }
    window.addEventListener('focus', onFocus)
    return () => {
      window.removeEventListener('focus', onFocus)
      subscriptions.forEach((s) => void s.then((unlisten) => unlisten()))
    }
  }, [])
}

export function App() {
  const [boot, setBoot] = useState<Boot>({ status: 'loading' })
  const view = useSettings((s) => s.view)
  const chatOn = useSettings((s) => s.features.chat)
  const importOn = useSettings((s) => s.features.youtubeImport)
  const importOpen = useImport((s) => s.open)
  const searchOn = useSettings((s) => s.features.search)
  const searchOpen = useSearch((s) => s.panelOpen)
  const manifest = useWorkspace((s) => s.manifest)
  const tab = useWorkspace(activeTab)
  const ui = useUi()

  useEffect(() => {
    startApp().then(
      () => setBoot({ status: 'ready' }),
      (e) => {
        logError('start', e)
        setBoot({ status: 'error', message: errorMessage(e) })
      },
    )
  }, [])
  useEffect(installShortcuts, [])
  useCoreEvents()

  if (boot.status === 'loading') return <div className="ib-app-empty" />
  if (boot.status === 'error') return <div className="ib-app-empty">Inkboard couldn't start: {boot.message}</div>

  const rootMissing = view !== null && !view.rootOk
  return (
    <div className={cx('ib-app', !ui.sidebarOpen && 'no-sidebar', chatOn && !ui.chatOpen && 'no-chat')}>
      <TitleBar />
      <div className="ib-app-main">
        <div className="ib-app-sidebar">
          <Sidebar />
        </div>
        {manifest && tab ? (
          <CanvasHost
            key={`${manifest.id}/${tab.id}`}
            workspaceId={manifest.id}
            tab={tab}
            keymap={view?.keymap ?? DEFAULT_KEYMAP}
          />
        ) : (
          <div className="ib-app-empty">{rootMissing ? '' : 'No inkboard is open'}</div>
        )}
        {chatOn && manifest && (
          <>
            {!ui.chatOpen && <ChatReopenButton />}
            <div className="ib-app-chat" inert={!ui.chatOpen}>
              <ChatPanel />
            </div>
          </>
        )}
      </div>
      {rootMissing && <RootPicker />}
      {ui.settingsSection && <SettingsModal section={ui.settingsSection} />}
      {ui.newInkboardOpen && <NewInkboardDialog />}
      {importOn && importOpen && manifest && <ImportDialog />}
      {searchOn && searchOpen && manifest && <SearchPanel />}
      <ConfirmDialog />
      {ui.tourOpen && !rootMissing && tab && <Tour />}
      <Toasts />
    </div>
  )
}
