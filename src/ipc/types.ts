// Mirrors the Rust structs in src-tauri/src (serde camelCase). Hand-written for Phase 1; keep in sync.

export const FEATURES = [
  'chat',
  'mcpCanvasTools',
  'youtubeImport',
  'whisperFallback',
  'fileImport',
  'search',
  'export',
] as const

export type Feature = (typeof FEATURES)[number]
export type FeatureSet = Record<Feature, boolean>

export const TOOL_KEYS = ['select', 'pen', 'eraser', 'text', 'shape', 'arrow', 'sheet'] as const
export type ToolKey = (typeof TOOL_KEYS)[number]
export type Keymap = Record<ToolKey, string>

export interface Settings {
  version: number
  rootFolder: string
  openLastWorkspace: boolean
  lastWorkspace: string | null
  defaultAgent: 'claude' | 'codex'
  allowAgentShell: boolean
  keymap: Keymap
  features: Partial<Record<Feature, boolean>>
  whisperModel: string
  ytDlpAutoUpdate: boolean
  tourSeen: boolean
}

export interface SettingsView extends Settings {
  effectiveFeatures: FeatureSet
  rootOk: boolean
}

export interface WorkspaceSummary {
  id: string
  name: string
  tabCount: number
}

export interface TabMeta {
  id: string
  title: string
  file: string
}

export const BOARD_BACKGROUNDS = ['bg-1', 'bg-2', 'bg-3', 'bg-4', 'bg-5'] as const
export type BoardBackground = (typeof BOARD_BACKGROUNDS)[number]
export const BOARD_PATTERNS = ['dots', 'grid', 'plain'] as const
export type BoardPattern = (typeof BOARD_PATTERNS)[number]

export interface BoardSettings {
  background: BoardBackground
  pattern: BoardPattern
}

export interface WorkspaceManifest {
  version: number
  id: string
  name: string
  createdAt: string
  tabs: TabMeta[]
  lastTabId: string | null
  board: BoardSettings
  agent: string
}

export interface WorkspacePatch {
  name?: string
  board?: BoardSettings
  tabOrder?: string[]
  lastTabId?: string
}

export type BoardTemplate = 'blank' | 'welcome'

/** `tldraw` is a document snapshot `{ store, schema }`, or null for a tab the UI has not filled yet. */
export interface BoardFile {
  version: number
  tabId: string
  rev: number
  savedAt: string
  tldraw: TldrawSnapshot | null
  template?: BoardTemplate
}

export interface TldrawSnapshot {
  store: Record<string, unknown>
  schema: unknown
}

export interface SaveResult {
  rev: number
  savedAt: string
}

export interface BackupInfo {
  id: string
  savedAt: string
}

export interface AppError {
  code: string
  message: string
  detail?: string
}

export function isAppError(value: unknown): value is AppError {
  return typeof value === 'object' && value !== null && 'code' in value && 'message' in value
}

// ---- linked and generated files (07, 03 §10) ----

export type LinkKind = 'image' | 'pdf' | 'docx' | 'other'
export type FileState = 'ok' | 'missing' | 'offline'

export interface FileIdentity {
  volumeUuid?: string | null
  fileId: number
  size: number
  mtime: string
}

/** What the clipboard carries for a linked item, so another inkboard can link the same file. */
export interface LinkRecord {
  name: string
  kind: LinkKind
  path: string
  bookmark?: string | null
  identity: FileIdentity
}

/** What `link_add` links: a file on the Mac, or a record pasted from another inkboard. With
 * `replaces`, a file that can't replace an item of that kind is refused before it is linked. */
export type LinkSource = { sourcePath: string; replaces?: LinkKind } | { record: LinkRecord }

export interface ClipRecord {
  linkId: string
  record: LinkRecord
}

export interface LinkRef {
  linkId: string
  kind: LinkKind
  name: string
  size: number
  width?: number
  height?: number
  textPath?: string
  status: FileState
}

/** The state of one linked file (`linkId`) or generated file (`assetPath`). */
export interface FileStatus {
  linkId?: string
  assetPath?: string
  status: FileState
  /** Last known location, `~`-relative. */
  location?: string
  name?: string
  kind?: LinkKind
  size?: number
  /** Natural size of a relocated image. */
  width?: number
  height?: number
}

export interface AssetRef {
  path: string
  name: string
  size: number
  mimeType: string
  width?: number
  height?: number
}

export type OpenTarget = { linkId: string } | { assetPath: string }

/** `asset_open` opens an accepted file in its app, and only shows anything else in Finder. */
export type OpenResult = 'opened' | 'revealed'

export interface LinkStatusChangedEvent {
  workspaceId: string
  linkId?: string
  assetPath?: string
  status: FileState
  location?: string
}

export interface BoardChangedEvent {
  workspaceId: string
  tabId: string
  rev: number
}

export interface WorkspaceChangedEvent {
  workspaceId: string
}

export interface MenuActionEvent {
  id: string
}

export interface CoreEvents {
  'board-changed': BoardChangedEvent
  'workspace-changed': WorkspaceChangedEvent
  'menu-action': MenuActionEvent
  'link-status-changed': LinkStatusChangedEvent
}

/** Files dragged over the window, from the webview (positions in CSS pixels of the window). */
export type FileDragEvent =
  | { type: 'enter' | 'over'; x: number; y: number }
  | { type: 'drop'; x: number; y: number; paths: string[] }
  | { type: 'leave' }
