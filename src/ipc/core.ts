import type {
  AgentId,
  AgentStatus,
  AssetRef,
  BackupInfo,
  BoardFile,
  ChatContext,
  ChatMessage,
  CleanupScan,
  ClipRecord,
  CoreEvents,
  FileDragEvent,
  FileStatus,
  LinkSource,
  LinkRef,
  OpenResult,
  OpenTarget,
  SaveResult,
  SearchHit,
  Settings,
  SettingsView,
  TabMeta,
  TldrawSnapshot,
  VideoRequest,
  VideoStarted,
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
  workspaceSnapshot(id: string): Promise<WorkspaceManifest>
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
  // Linked and generated files (07).
  linkAdd(workspaceId: string, source: LinkSource): Promise<LinkRef>
  linkResolve(workspaceId: string, linkIds?: string[], assetPaths?: string[]): Promise<FileStatus[]>
  linkRelocate(workspaceId: string, linkId: string, newPath: string): Promise<FileStatus>
  linkRecords(workspaceId: string, linkIds: string[]): Promise<ClipRecord[]>
  /** What a cleanup would remove (07 §8). Needs `fileImport`. */
  assetsCleanupScan(workspaceId: string): Promise<CleanupScan>
  /** Removes what the user confirmed; `conflict` when a new scan differs. */
  assetsCleanupApply(workspaceId: string, expected: CleanupScan): Promise<CleanupScan>
  assetSave(workspaceId: string, bytes: Uint8Array, name: string): Promise<AssetRef>
  assetCopy(workspaceId: string, fromWorkspaceId: string, path: string): Promise<AssetRef>
  assetOpen(workspaceId: string, target: OpenTarget): Promise<OpenResult>
  /** Paths of files copied in Finder. */
  clipboardFiles(): Promise<string[]>
  // Chat (05): replies stream as `chat-delta` events.
  agentSend(workspaceId: string, agent: AgentId, text: string, context: ChatContext): Promise<{ runId: string }>
  agentStop(runId: string): Promise<void>
  agentHistory(workspaceId: string, agent: AgentId): Promise<ChatMessage[]>
  /** Keeps the conversation file aside and forgets the session; refused while a reply runs. */
  agentNewChat(workspaceId: string, agent: AgentId): Promise<void>
  agentCheck(agent: AgentId): Promise<AgentStatus>
  /** Opens Terminal on the CLI's own login (`claude auth login`, `codex login`). */
  agentLogin(agent: AgentId): Promise<void>
  mcpReply(id: string, value: Record<string, unknown>): Promise<void>
  videoImport(workspaceId: string, request: VideoRequest): Promise<VideoStarted>
  videoRetry(jobId: string): Promise<VideoStarted>
  videoCancel(jobId: string): Promise<void>
  search(workspaceId: string | null, query: string): Promise<SearchHit[]>
  /** A URL the webview can draw: a linked image (`version` busts the cache) or a generated file. */
  linkUrl(linkId: string, version: number): string
  assetUrl(workspaceId: string, path: string): Promise<string>
  /** The pages of a linked PDF, or of a Word document as the core drew them (07 §6). */
  linkPdf(linkId: string, version: number): Promise<Uint8Array>
  /** A linked Word document's own bytes, as .docx, for Edit as sheets (07 §7). Never written. */
  linkSource(workspaceId: string, linkId: string): Promise<Uint8Array>
  /** Native dialogs: the fake core answers them from test fixtures. */
  pickFolder(defaultPath?: string): Promise<string | null>
  pickSavePath(defaultName: string, extension: 'pdf' | 'png' | 'docx'): Promise<string | null>
  pickFile(defaultPath?: string): Promise<string | null>
}

export type Unlisten = () => void

export interface CoreEventsApi {
  listen<K extends keyof CoreEvents>(event: K, handler: (payload: CoreEvents[K]) => void): Promise<Unlisten>
  /** Files dragged from Finder over the window (Tauri's webview drag-and-drop, 07 §1). */
  onFileDrag(handler: (event: FileDragEvent) => void): Promise<Unlisten>
}
