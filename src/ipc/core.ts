import type {
  BackupInfo,
  BoardFile,
  CoreEvents,
  SaveResult,
  Settings,
  SettingsView,
  TabMeta,
  TldrawSnapshot,
  WorkspaceManifest,
  WorkspacePatch,
  WorkspaceSummary,
} from './types'

/** Every command the UI may call (02 §6). The Tauri core and the fake core both implement it. */
export interface CoreApi {
  settingsGet(): Promise<SettingsView>
  settingsSet(settings: Settings): Promise<SettingsView>
  workspaceList(): Promise<WorkspaceSummary[]>
  workspaceCreate(name: string): Promise<WorkspaceSummary>
  workspaceOpen(id: string): Promise<WorkspaceManifest>
  workspaceUpdate(id: string, patch: WorkspacePatch): Promise<WorkspaceManifest>
  tabCreate(workspaceId: string, title?: string): Promise<TabMeta>
  tabRename(workspaceId: string, tabId: string, title: string): Promise<TabMeta>
  tabDuplicate(workspaceId: string, tabId: string): Promise<TabMeta>
  tabDelete(workspaceId: string, tabId: string): Promise<WorkspaceManifest>
  boardLoad(workspaceId: string, tabId: string): Promise<BoardFile>
  boardSave(workspaceId: string, tabId: string, snapshot: TldrawSnapshot, rev: number): Promise<SaveResult>
  boardBackups(workspaceId: string, tabId: string): Promise<BackupInfo[]>
  boardRestore(workspaceId: string, tabId: string, backupId: string): Promise<BoardFile>
  revealInFinder(workspaceId: string, tabId?: string): Promise<void>
  exportWrite(path: string, bytes: Uint8Array): Promise<void>
  logWrite(level: 'error' | 'warn' | 'info', message: string): Promise<void>
  /** Native dialogs: the fake core answers them from test fixtures. */
  pickFolder(defaultPath?: string): Promise<string | null>
  pickSavePath(defaultName: string, extension: 'pdf' | 'png'): Promise<string | null>
}

export type Unlisten = () => void

export interface CoreEventsApi {
  listen<K extends keyof CoreEvents>(event: K, handler: (payload: CoreEvents[K]) => void): Promise<Unlisten>
}
