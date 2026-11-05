import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { open, save } from '@tauri-apps/plugin-dialog'
import type { CoreApi, CoreEventsApi } from './core'
import type { AppError, CoreEvents } from './types'

export const tauriCore: CoreApi = {
  settingsGet: () => invoke('settings_get'),
  settingsSet: (settings) => invoke('settings_set', { settings }),
  workspaceList: () => invoke('workspace_list'),
  workspaceCreate: (name) => invoke('workspace_create', { name }),
  workspaceOpen: (id) => invoke('workspace_open', { id }),
  workspaceSnapshot: (id) => invoke('workspace_snapshot', { id }),
  workspaceUpdate: (id, patch) => invoke('workspace_update', { id, patch }),
  tabCreate: (workspaceId, title) => invoke('tab_create', { workspaceId, title: title ?? null }),
  tabRename: (workspaceId, tabId, title) => invoke('tab_rename', { workspaceId, tabId, title }),
  tabDuplicate: (workspaceId, tabId) => invoke('tab_duplicate', { workspaceId, tabId }),
  tabDelete: (workspaceId, tabId) => invoke('tab_delete', { workspaceId, tabId }),
  boardLoad: (workspaceId, tabId) => invoke('board_load', { workspaceId, tabId }),
  boardSave: (workspaceId, tabId, snapshot, rev) => invoke('board_save', { workspaceId, tabId, snapshot, rev }),
  boardBackups: (workspaceId, tabId) => invoke('board_backups', { workspaceId, tabId }),
  boardRestore: (workspaceId, tabId, backupId) => invoke('board_restore', { workspaceId, tabId, backupId }),
  revealInFinder: (workspaceId, tabId) => invoke('reveal_in_finder', { workspaceId, tabId: tabId ?? null }),
  exportWrite: (path, bytes) => invoke('export_write', bytes, { headers: { 'x-path': encodeURIComponent(path) } }),
  logWrite: (level, message) => invoke('log_write', { level, message }),
  pickFolder: async (defaultPath) => {
    const picked = await open({ directory: true, multiple: false, defaultPath })
    return typeof picked === 'string' ? picked : null
  },
  linkAdd: (workspaceId, source) =>
    invoke('link_add', {
      workspaceId,
      sourcePath: 'sourcePath' in source ? source.sourcePath : null,
      record: 'record' in source ? source.record : null,
      replaces: 'sourcePath' in source ? (source.replaces ?? null) : null,
    }),
  linkResolve: (workspaceId, linkIds, assetPaths) =>
    invoke('link_resolve', { workspaceId, linkIds: linkIds ?? null, assetPaths: assetPaths ?? null }),
  linkRelocate: (workspaceId, linkId, newPath) => invoke('link_relocate', { workspaceId, linkId, newPath }),
  linkRecords: (workspaceId, linkIds) => invoke('link_records', { workspaceId, linkIds }),
  assetsCleanupScan: (workspaceId) => invoke('assets_cleanup_scan', { workspaceId }),
  assetsCleanupApply: (workspaceId, expected) => invoke('assets_cleanup_apply', { workspaceId, expected }),
  assetSave: (workspaceId, bytes, name) =>
    invoke('asset_save', bytes, {
      headers: { 'x-workspace': encodeURIComponent(workspaceId), 'x-name': encodeURIComponent(name) },
    }),
  assetCopy: (workspaceId, fromWorkspaceId, path) => invoke('asset_copy', { workspaceId, fromWorkspaceId, path }),
  assetOpen: (workspaceId, target) => invoke('asset_open', { workspaceId, target }),
  clipboardFiles: () => invoke('clipboard_files'),
  agentSend: (workspaceId, agent, text, context) => invoke('agent_send', { workspaceId, agent, text, context }),
  agentStop: (runId) => invoke('agent_stop', { runId }),
  agentHistory: (workspaceId, agent) => invoke('agent_history', { workspaceId, agent }),
  agentNewChat: (workspaceId, agent) => invoke('agent_new_chat', { workspaceId, agent }),
  agentCheck: (agent) => invoke('agent_check', { agent }),
  agentLogin: (agent) => invoke('agent_login', { agent }),
  mcpReply: (id, value) => invoke('mcp_reply', { id, value }),
  videoImport: (workspaceId, request) => invoke('video_import', { workspaceId, request }),
  videoRetry: (jobId) => invoke('video_retry', { jobId }),
  videoCancel: (jobId) => invoke('video_cancel', { jobId }),
  search: (workspaceId, query) => invoke('search', { workspaceId, query }),
  linkUrl: (linkId, version) => `inklink://localhost/${encodeURIComponent(linkId)}?v=${version}`,
  linkPdf: async (linkId, version) => {
    const response = await fetch(tauriCore.linkUrl(linkId, version))
    if (!response.ok) throw { code: 'not_found', message: "That file can't be found" } satisfies AppError
    return new Uint8Array(await response.arrayBuffer())
  },
  linkSource: async (workspaceId, linkId) =>
    new Uint8Array(await invoke<ArrayBuffer>('link_source', { workspaceId, linkId })),
  assetUrl: async (workspaceId, path) => convertFileSrc(await invoke<string>('asset_path', { workspaceId, path })),
  pickFile: async (defaultPath) => {
    const picked = await open({ directory: false, multiple: false, defaultPath })
    return typeof picked === 'string' ? picked : null
  },
  pickSavePath: async (defaultName, extension) =>
    (await save({ defaultPath: defaultName, filters: [{ name: extension.toUpperCase(), extensions: [extension] }] })) ??
    null,
}

export const tauriEvents: CoreEventsApi = {
  listen: (event, handler) => listen<CoreEvents[typeof event]>(event, (e) => handler(e.payload)),
  // Tauri reports physical pixels; the UI works in CSS pixels.
  onFileDrag: (handler) =>
    getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (payload.type === 'leave') return handler({ type: 'leave' })
      const scale = window.devicePixelRatio || 1
      const x = payload.position.x / scale
      const y = payload.position.y / scale
      if (payload.type === 'drop') return handler({ type: 'drop', x, y, paths: payload.paths })
      handler({ type: payload.type, x, y })
    }),
}
