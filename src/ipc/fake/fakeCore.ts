// In-memory core for E2E tests and browser development (09 §3). Follows the Rust core's rules.
import { DEFAULT_FEATURES, effectiveFeatures, flagState } from '../../features/flags'
import type { CoreApi, CoreEventsApi, Unlisten } from '../core'
import type {
  CleanupScan,
  AgentId,
  AppError,
  BackupInfo,
  BoardFile,
  BoardTemplate,
  ChatContext,
  CoreEvents,
  FeatureSet,
  FileDragEvent,
  LinkSource,
  OpenTarget,
  Settings,
  SettingsView,
  TabMeta,
  VideoRequest,
  WorkspaceManifest,
  WorkspaceSummary,
} from '../types'
import { FakeAgents } from './fakeAgents'
import { FakeLinks } from './fakeLinks'
import { FakeVideo } from './fakeVideo'
import { searchBoards } from './fakeSearch'
import { words } from '../../search/text'
import { invalid, slugify, uniqueSlug, validateName, validateTabTitle } from './names'

/** How many inkboards File → Open Recent keeps (matches the core). */
const RECENT_MAX = 8
const ROOT = '/Users/you/Notes'
const KEYMAP_DEFAULTS = { select: 'v', pen: 'p', eraser: 'e', text: 't', shape: 's', arrow: 'a', sheet: 'l' }

interface FakeWorkspace {
  manifest: WorkspaceManifest
  boards: Map<string, BoardFile>
  backups: Map<string, { info: BackupInfo; board: BoardFile }[]>
  corrupt: Set<string>
}

export interface FakeOptions {
  features?: FeatureSet
  tourSeen?: boolean
  rootOk?: boolean
}

const now = () => new Date().toISOString()
const clone = <T>(v: T): T => structuredClone(v)
const notFound = (message: string): AppError => ({ code: 'not_found', message })

export class FakeCore implements CoreApi, CoreEventsApi {
  private settings: Settings
  private features: FeatureSet
  private rootOk: boolean
  /** Notes folders that hold no inkboards when chosen (tests of the empty-folder state). */
  readonly emptyFolders = new Set<string>()
  private workspaces = new Map<string, FakeWorkspace>()
  private listeners = new Map<string, Set<(payload: unknown) => void>>()
  private dragListeners = new Set<(event: FileDragEvent) => void>()
  private nextId = 1
  private openWorkspaceId: string | null = null
  /** The pretend Mac file system and each inkboard's links and generated files. */
  readonly links = new FakeLinks(
    () => this.features.fileImport,
    (workspaceId, status) => this.emit('link-status-changed', { workspaceId, ...status }),
    (workspaceId) => [...(this.workspaces.get(workspaceId)?.boards.values() ?? [])].map((b) => b.tldraw),
  )
  /** The pretend Claude Code and Codex. */
  readonly agents = new FakeAgents({
    chatOn: () => this.features.chat,
    workspace: (id) => {
      const { name, tabs } = this.ws(id).manifest
      return { name, tabs: clone(tabs) }
    },
    emit: (event) => this.emit('chat-delta', event),
    canDraw: () => this.features.mcpCanvasTools,
    draw: (workspaceId, tabId, title) => this.fakeDiagram(workspaceId, tabId, title),
  })
  /** The pretend video import. */
  readonly video = new FakeVideo({
    on: () => this.features.youtubeImport,
    whisperOn: () => this.features.whisperFallback,
    notesOn: () => this.features.chat && this.features.mcpCanvasTools,
    emit: (event) => this.emit('video-progress', event),
    createTab: async (workspaceId, title) => {
      const tab = await this.tabCreate(workspaceId, title)
      this.emit('workspace-changed', { workspaceId })
      return tab
    },
    hasTab: (workspaceId, tabId) => this.ws(workspaceId).manifest.tabs.some((t) => t.id === tabId),
    writeNotes: (workspaceId, tabId, markdown) =>
      this.canvasCall(workspaceId, tabId, 'add_sheet', { tab: tabId, markdown }).then(() => {}),
  })
  /** Test controls. */
  private mcpPending = new Map<string, (value: Record<string, unknown>) => void>()
  readonly mcpReplies: Record<string, unknown>[] = []

  /** Drives the same UI event/reply path that the loopback MCP server uses. */
  canvasCall(
    workspaceId: string,
    tabId: string,
    tool: string,
    args: Record<string, unknown>,
    expiresAt = Date.now() + 30_000,
  ): Promise<Record<string, unknown>> {
    const id = `fake_mcp_${crypto.randomUUID()}`
    return new Promise((resolve, reject) => {
      this.mcpPending.set(id, (value) => {
        this.mcpReplies.push(value)
        if (typeof value.error === 'string') reject(new Error(value.error))
        else resolve(value)
      })
      this.emit('mcp-call', { id, tool, workspaceId, tabId, args, expiresAt })
    })
  }

  private fakeDiagram(workspaceId: string, tabId: string, title: string): Promise<void> {
    return this.canvasCall(workspaceId, tabId, 'add_diagram', {
      tab: tabId,
      layout: 'mindmap',
      near: 'empty',
      title,
      nodes: [
        { id: 'topic', label: 'My notes', shape: 'ellipse' },
        { id: 'idea', label: 'Key idea' },
        { id: 'detail', label: 'Details' },
      ],
      edges: [
        { from: 'topic', to: 'idea' },
        { from: 'topic', to: 'detail' },
      ],
    }).then(() => {})
  }
  nextFolder: string | null = null
  nextFile: string | null = null
  nextSavePath: string | null = null
  exports: { path: string; size: number; head: number[] }[] = []
  /** The bytes of the last file written by an export. */
  lastExport: Uint8Array | null = null
  saveCount = 0
  logs: { level: string; message: string }[] = []

  constructor(options: FakeOptions = {}) {
    this.features = options.features ?? DEFAULT_FEATURES
    this.rootOk = options.rootOk ?? true
    this.settings = {
      version: 1,
      rootFolder: ROOT,
      openLastWorkspace: true,
      lastWorkspace: null,
      recentWorkspaces: [],
      defaultAgent: 'claude',
      allowAgentShell: false,
      keymap: { ...KEYMAP_DEFAULTS },
      // A flag state reads as saved overrides, so this session and the next launch agree.
      features: options.features ? { ...options.features } : {},
      whisperModel: 'base.en',
      ytDlpAutoUpdate: true,
      tourSeen: options.tourSeen ?? false,
    }
    if (this.rootOk) this.ensureWelcome()
  }

  // ---- events ----
  async listen<K extends keyof CoreEvents>(event: K, handler: (payload: CoreEvents[K]) => void): Promise<Unlisten> {
    const set = this.listeners.get(event) ?? new Set()
    set.add(handler as (payload: unknown) => void)
    this.listeners.set(event, set)
    return () => set.delete(handler as (payload: unknown) => void)
  }

  emit<K extends keyof CoreEvents>(event: K, payload: CoreEvents[K]) {
    this.listeners.get(event)?.forEach((h) => h(payload))
  }

  async onFileDrag(handler: (event: FileDragEvent) => void): Promise<Unlisten> {
    this.dragListeners.add(handler)
    return () => this.dragListeners.delete(handler)
  }

  /** Drags files from the pretend Finder over the window point (x, y), then drops, leaves or stays. */
  dragFiles(paths: string[], x: number, y: number, end: 'drop' | 'leave' | 'hover' = 'drop') {
    const send = (event: FileDragEvent) => this.dragListeners.forEach((h) => h(event))
    send({ type: 'enter', x, y })
    send({ type: 'over', x, y })
    if (end === 'drop') send({ type: 'drop', x, y, paths })
    if (end === 'leave') send({ type: 'leave' })
  }

  // ---- settings ----
  private view(): SettingsView {
    // Inkboards that are gone drop out of the list, as the core does when listing.
    const recentWorkspaces = this.settings.recentWorkspaces.filter((id) => this.workspaces.has(id))
    return {
      ...clone({ ...this.settings, recentWorkspaces }),
      effectiveFeatures: { ...this.features },
      rootOk: this.rootOk,
    }
  }

  /** The menu's Clear Menu (native in the app, so not part of the core API). */
  clearRecent() {
    this.settings = { ...this.settings, recentWorkspaces: [] }
  }

  async settingsGet() {
    return this.view()
  }

  async settingsSet(next: Settings) {
    const keys = Object.values(next.keymap)
    if (keys.some((k) => !/^[a-z]$/.test(k)) || new Set(keys).size !== keys.length) {
      throw invalid('Each tool needs its own letter key')
    }
    const { effectiveFeatures: _e, rootOk: _r, ...plain } = next as Settings & Partial<SettingsView>
    const rootChanged = plain.rootFolder !== this.settings.rootFolder
    this.settings = {
      ...clone(plain),
      lastWorkspace: this.settings.lastWorkspace,
      recentWorkspaces: this.settings.recentWorkspaces,
    }
    // Choosing a folder in the fake always picks a writable one.
    if (rootChanged || !this.rootOk) {
      if (rootChanged) this.workspaces.clear()
      this.rootOk = true
      // A folder a test marked as empty has no inkboards, so no Welcome is made for it.
      if (!this.emptyFolders.has(plain.rootFolder)) this.ensureWelcome()
    }
    return this.view()
  }

  /** What the next launch would compute from the saved overrides. */
  featuresAfterRestart(): FeatureSet {
    return effectiveFeatures(DEFAULT_FEATURES, this.settings.features)
  }

  // ---- workspaces ----
  private requireRoot() {
    if (!this.rootOk) throw { code: 'root_invalid', message: 'Choose a notes folder' } satisfies AppError
  }

  private ws(id: string): FakeWorkspace {
    const ws = this.workspaces.get(id)
    if (!ws) throw notFound('That inkboard no longer exists')
    return ws
  }

  private nameTaken(name: string, except?: string) {
    return [...this.workspaces.values()].some(
      (w) => w.manifest.id !== except && w.manifest.name.toLowerCase() === name.toLowerCase(),
    )
  }

  private summary(ws: FakeWorkspace): WorkspaceSummary {
    return { id: ws.manifest.id, name: ws.manifest.name, tabCount: ws.manifest.tabs.length }
  }

  async workspaceList() {
    this.requireRoot()
    return [...this.workspaces.values()]
      .map((w) => this.summary(w))
      .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()))
  }

  /** Creates an inkboard with one tab; `tabs` lets fixtures add more. */
  createWorkspace(name: string, tabs: { title: string; template: BoardTemplate }[]): FakeWorkspace {
    const id = `w_${(this.nextId++).toString(16).padStart(8, '0')}`
    const ws: FakeWorkspace = {
      manifest: {
        version: 1,
        id,
        name,
        createdAt: now(),
        tabs: [],
        lastTabId: null,
        board: { background: 'bg-1', pattern: 'dots' },
        agent: this.settings.defaultAgent,
      },
      boards: new Map(),
      backups: new Map(),
      corrupt: new Set(),
    }
    for (const t of tabs) this.addTab(ws, t.title, t.template)
    ws.manifest = { ...ws.manifest, lastTabId: ws.manifest.tabs[0]?.id ?? null }
    this.workspaces.set(id, ws)
    return ws
  }

  private ensureWelcome() {
    if (this.workspaces.size > 0) return
    this.createWorkspace('Welcome', [{ title: 'Getting started', template: 'welcome' }])
  }

  async workspaceCreate(raw: string) {
    this.requireRoot()
    const name = validateName(raw)
    if (this.nameTaken(name)) throw { code: 'name_taken', message: 'An inkboard with this name already exists' }
    return this.summary(this.createWorkspace(name, [{ title: 'Tab 1', template: 'blank' }]))
  }

  async workspaceOpen(id: string) {
    const ws = this.ws(id)
    this.openWorkspaceId = id
    const recent = [id, ...this.settings.recentWorkspaces.filter((r) => r !== id)].slice(0, RECENT_MAX)
    this.settings = { ...this.settings, lastWorkspace: ws.manifest.name, recentWorkspaces: recent }
    return clone(ws.manifest)
  }

  async workspaceSnapshot(id: string) {
    return clone(this.ws(id).manifest)
  }

  async workspaceUpdate(id: string, patch: Parameters<CoreApi['workspaceUpdate']>[1]) {
    const ws = this.ws(id)
    let next = { ...ws.manifest }
    if (patch.name !== undefined) {
      const name = validateName(patch.name)
      if (this.nameTaken(name, id)) throw { code: 'name_taken', message: 'An inkboard with this name already exists' }
      next = { ...next, name }
    }
    if (patch.board) next = { ...next, board: { ...patch.board } }
    if (patch.tabOrder) {
      const order = patch.tabOrder
      if (order.length !== next.tabs.length) throw invalid('The tab order must list every tab once')
      next = { ...next, tabs: order.map((tid) => next.tabs.find((t) => t.id === tid)!) }
    }
    if (patch.lastTabId && next.tabs.some((t) => t.id === patch.lastTabId))
      next = { ...next, lastTabId: patch.lastTabId }
    if (patch.agent !== undefined) {
      if (patch.agent !== 'claude' && patch.agent !== 'codex') throw invalid('Unknown agent')
      next = { ...next, agent: patch.agent }
    }
    ws.manifest = next
    return clone(next)
  }

  // ---- tabs ----
  private addTab(ws: FakeWorkspace, title: string, template: BoardTemplate, after?: string): TabMeta {
    const taken = new Set(ws.manifest.tabs.map((t) => t.file.replace(/^tabs\/|\.board\.json$/g, '')))
    const slug = uniqueSlug(slugify(title), taken)
    const tab: TabMeta = {
      id: `t_${(this.nextId++).toString(16).padStart(8, '0')}`,
      title,
      file: `tabs/${slug}.board.json`,
    }
    ws.boards.set(tab.id, { version: 1, tabId: tab.id, rev: 0, savedAt: now(), tldraw: null, template })
    const tabs = [...ws.manifest.tabs]
    const at = after ? tabs.findIndex((t) => t.id === after) + 1 : tabs.length
    tabs.splice(at, 0, tab)
    ws.manifest = { ...ws.manifest, tabs }
    return tab
  }

  private tab(ws: FakeWorkspace, tabId: string): TabMeta {
    const tab = ws.manifest.tabs.find((t) => t.id === tabId)
    if (!tab) throw notFound('That tab no longer exists')
    return tab
  }

  async tabCreate(workspaceId: string, title?: string) {
    const ws = this.ws(workspaceId)
    return clone(this.addTab(ws, title ? validateTabTitle(title) : 'Untitled', 'blank'))
  }

  async tabRename(workspaceId: string, tabId: string, raw: string) {
    const ws = this.ws(workspaceId)
    const title = validateTabTitle(raw)
    const tab = { ...this.tab(ws, tabId), title }
    ws.manifest = { ...ws.manifest, tabs: ws.manifest.tabs.map((t) => (t.id === tabId ? tab : t)) }
    return clone(tab)
  }

  async tabDuplicate(workspaceId: string, tabId: string) {
    const ws = this.ws(workspaceId)
    const source = this.tab(ws, tabId)
    const copy = this.addTab(ws, `${source.title} copy`, 'blank', tabId)
    const board = ws.boards.get(tabId)!
    ws.boards.set(copy.id, { ...clone(board), tabId: copy.id, rev: 0, savedAt: now() })
    return clone(copy)
  }

  async tabDelete(workspaceId: string, tabId: string) {
    const ws = this.ws(workspaceId)
    this.tab(ws, tabId)
    if (ws.manifest.tabs.length === 1) this.addTab(ws, 'Untitled', 'blank')
    const index = ws.manifest.tabs.findIndex((t) => t.id === tabId)
    const tabs = ws.manifest.tabs.filter((t) => t.id !== tabId)
    const lastTabId =
      ws.manifest.lastTabId && ws.manifest.lastTabId !== tabId
        ? ws.manifest.lastTabId
        : tabs[Math.min(index, tabs.length - 1)].id
    ws.boards.delete(tabId)
    ws.manifest = { ...ws.manifest, tabs, lastTabId }
    return clone(ws.manifest)
  }

  // ---- boards ----
  async boardLoad(workspaceId: string, tabId: string) {
    const ws = this.ws(workspaceId)
    this.tab(ws, tabId)
    if (ws.corrupt.has(tabId)) throw { code: 'corrupt', message: "This tab couldn't be read" } satisfies AppError
    return clone(ws.boards.get(tabId)!)
  }

  async boardSave(workspaceId: string, tabId: string, snapshot: BoardFile['tldraw'], rev: number) {
    const ws = this.ws(workspaceId)
    this.tab(ws, tabId)
    const current = ws.boards.get(tabId)!
    if (rev <= current.rev) return { rev: current.rev, savedAt: current.savedAt }
    this.backup(ws, tabId, current)
    const board: BoardFile = { version: 1, tabId, rev, savedAt: now(), tldraw: clone(snapshot) }
    ws.boards.set(tabId, board)
    ws.corrupt.delete(tabId)
    this.saveCount++
    return { rev, savedAt: board.savedAt }
  }

  private backup(ws: FakeWorkspace, tabId: string, board: BoardFile) {
    if (!board.tldraw) return
    const list = ws.backups.get(tabId) ?? []
    if (list.length > 0 && Date.now() - Date.parse(list[0].info.savedAt) < 10 * 60 * 1000) return
    const info = { id: board.savedAt.replace(/[:.]/g, '-'), savedAt: board.savedAt }
    ws.backups.set(tabId, [{ info, board: clone(board) }, ...list].slice(0, 20))
  }

  async boardBackups(workspaceId: string, tabId: string) {
    return (this.ws(workspaceId).backups.get(tabId) ?? []).map((b) => ({ ...b.info }))
  }

  async boardRestore(workspaceId: string, tabId: string, backupId: string) {
    const ws = this.ws(workspaceId)
    const found = ws.backups.get(tabId)?.find((b) => b.info.id === backupId)
    if (!found) throw notFound('That backup no longer exists')
    const current = ws.boards.get(tabId)!
    const board = { ...clone(found.board), rev: current.rev + 1, savedAt: now() }
    ws.boards.set(tabId, board)
    ws.corrupt.delete(tabId)
    return clone(board)
  }

  async revealInFinder(workspaceId: string) {
    this.ws(workspaceId)
  }

  async exportWrite(path: string, bytes: Uint8Array) {
    if (!this.features.export) throw { code: 'feature_disabled', message: 'Export is turned off' } satisfies AppError
    // The same check as the core's export_write.
    if (!/\.(png|pdf|docx)$/i.test(path) || !path.startsWith('/'))
      throw invalid('Exports are saved as .png, .pdf or .docx')
    this.exports.push({ path, size: bytes.byteLength, head: Array.from(bytes.slice(0, 8)) })
    this.lastExport = bytes.slice()
  }

  async logWrite(level: string, message: string) {
    this.logs.push({ level, message })
  }

  async pickFolder() {
    return this.nextFolder
  }

  async pickFile() {
    return this.nextFile
  }

  // ---- linked and generated files ----
  async linkAdd(workspaceId: string, source: LinkSource) {
    this.ws(workspaceId)
    return this.links.linkAdd(workspaceId, source)
  }

  async linkResolve(workspaceId: string, linkIds?: string[], assetPaths?: string[]) {
    this.ws(workspaceId)
    return this.links.linkResolve(workspaceId, linkIds, assetPaths)
  }

  async linkRelocate(workspaceId: string, linkId: string, newPath: string) {
    this.ws(workspaceId)
    return this.links.linkRelocate(workspaceId, linkId, newPath)
  }

  async linkRecords(workspaceId: string, linkIds: string[]) {
    return this.links.linkRecords(workspaceId, linkIds)
  }

  async assetsCleanupScan(workspaceId: string) {
    this.ws(workspaceId)
    return this.links.cleanupScan(workspaceId)
  }

  async assetsCleanupApply(workspaceId: string, expected: CleanupScan) {
    this.ws(workspaceId)
    return this.links.cleanupApply(workspaceId, expected)
  }

  async assetSave(workspaceId: string, bytes: Uint8Array, name: string) {
    this.ws(workspaceId)
    return this.links.assetSave(workspaceId, bytes, name)
  }

  async assetCopy(workspaceId: string, fromWorkspaceId: string, path: string) {
    this.ws(workspaceId)
    this.ws(fromWorkspaceId)
    return this.links.assetCopy(workspaceId, fromWorkspaceId, path)
  }

  async assetOpen(workspaceId: string, target: OpenTarget) {
    return this.links.assetOpen(workspaceId, target)
  }

  async clipboardFiles() {
    return this.links.clipboardFiles()
  }

  // ---- chat ----
  async agentSend(workspaceId: string, agent: AgentId, text: string, context: ChatContext) {
    return this.agents.send(workspaceId, agent, text, context)
  }

  async agentStop(runId: string) {
    return this.agents.stop(runId)
  }

  async agentHistory(workspaceId: string, agent: AgentId) {
    return this.agents.load(workspaceId, agent)
  }

  async agentNewChat(workspaceId: string, agent: AgentId) {
    return this.agents.newChat(workspaceId, agent)
  }

  async agentCheck(agent: AgentId) {
    return this.agents.check(agent)
  }

  async agentLogin(agent: AgentId) {
    return this.agents.login(agent)
  }

  async search(workspaceId: string | null, query: string) {
    if (!this.features.search) throw { code: 'feature_disabled', message: 'Search is turned off' } satisfies AppError
    const id = workspaceId ?? this.openWorkspaceId
    if (!id) throw notFound('Open an inkboard first')
    if (!words(query).length || query.length > 200) throw invalid('Search for 1 to 200 characters')
    const ws = this.ws(id)
    return searchBoards(ws.manifest.tabs, ws.boards, query)
  }

  async videoImport(workspaceId: string, request: VideoRequest) {
    this.ws(workspaceId)
    return this.video.import(workspaceId, request)
  }

  async videoRetry(jobId: string) {
    return this.video.retry(jobId)
  }

  async videoCancel(jobId: string) {
    this.video.cancel(jobId)
  }

  async mcpReply(id: string, value: Record<string, unknown>): Promise<void> {
    const answer = this.mcpPending.get(id)
    if (!answer) throw { code: 'not_found', message: 'MCP call is no longer waiting' }
    this.mcpPending.delete(id)
    answer(value)
  }

  linkUrl(linkId: string) {
    return this.links.linkUrl(this.openWorkspaceId, linkId)
  }

  async assetUrl(workspaceId: string, path: string) {
    return this.links.assetUrl(workspaceId, path)
  }

  async linkPdf(linkId: string) {
    return this.links.linkPdf(this.openWorkspaceId, linkId)
  }

  async linkSource(workspaceId: string, linkId: string) {
    this.ws(workspaceId)
    return this.links.linkSource(workspaceId, linkId)
  }

  async pickSavePath(defaultName: string) {
    return this.nextSavePath ?? `/Users/you/Desktop/${defaultName}`
  }

  // ---- test helpers ----
  workspaceByName(name: string) {
    return [...this.workspaces.values()].find((w) => w.manifest.name === name)
  }

  board(workspaceId: string, tabId: string) {
    return clone(this.ws(workspaceId).boards.get(tabId))
  }

  /** An external editor (agent, iCloud) rewrote the tab file. */
  externalWrite(workspaceId: string, tabId: string, tldraw: BoardFile['tldraw']) {
    const ws = this.ws(workspaceId)
    const current = ws.boards.get(tabId)!
    const rev = current.rev + 1
    ws.boards.set(tabId, { version: 1, tabId, rev, savedAt: now(), tldraw: clone(tldraw) })
    this.emit('board-changed', { workspaceId, tabId, rev })
  }

  corrupt(workspaceId: string, tabId: string) {
    const ws = this.ws(workspaceId)
    const board = ws.boards.get(tabId)!
    if (board.tldraw && !ws.backups.get(tabId)?.length) {
      ws.backups.set(tabId, [{ info: { id: 'b1', savedAt: board.savedAt }, board: clone(board) }])
    }
    ws.corrupt.add(tabId)
  }
}

export function fakeOptionsFromUrl(search: string): FakeOptions {
  const params = new URLSearchParams(search)
  return {
    features: flagState(params.get('flags')).features,
    tourSeen: params.get('tour') === 'seen',
    rootOk: params.get('root') !== 'missing',
  }
}
