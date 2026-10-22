import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { open, save } from '@tauri-apps/plugin-dialog'
import type { CoreApi, CoreEventsApi } from './core'
import type { CoreEvents } from './types'

export const tauriCore: CoreApi = {
  settingsGet: () => invoke('settings_get'),
  settingsSet: (settings) => invoke('settings_set', { settings }),
  workspaceList: () => invoke('workspace_list'),
  workspaceCreate: (name) => invoke('workspace_create', { name }),
  workspaceOpen: (id) => invoke('workspace_open', { id }),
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
  pickSavePath: async (defaultName, extension) =>
    (await save({ defaultPath: defaultName, filters: [{ name: extension.toUpperCase(), extensions: [extension] }] })) ??
    null,
}

export const tauriEvents: CoreEventsApi = {
  listen: (event, handler) => listen<CoreEvents[typeof event]>(event, (e) => handler(e.payload)),
}
