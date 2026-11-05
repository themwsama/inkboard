import { describe, expect, test } from 'vitest'
import { DEFAULT_FEATURES, flagState } from '../../features/flags'
import { FakeCore, fakeOptionsFromUrl } from './fakeCore'

describe('FakeCore', () => {
  test('first launch has a Welcome inkboard with a Getting started tab', async () => {
    const core = new FakeCore()
    const list = await core.workspaceList()
    expect(list.map((w) => w.name)).toEqual(['Welcome'])
    const ws = core.workspaceByName('Welcome')!
    expect(ws.manifest.tabs.map((t) => t.title)).toEqual(['Getting started'])
  })

  test('a missing root refuses inkboard commands until a folder is chosen', async () => {
    const core = new FakeCore({ rootOk: false })
    await expect(core.workspaceList()).rejects.toMatchObject({ code: 'root_invalid' })
    await expect(core.workspaceCreate('Bio')).rejects.toMatchObject({ code: 'root_invalid' })
    const settings = await core.settingsGet()
    const next = await core.settingsSet({ ...settings, rootFolder: settings.rootFolder })
    expect(next.rootOk).toBe(true)
    expect((await core.workspaceList()).map((w) => w.name)).toEqual(['Welcome'])
  })

  test('rejects a duplicate inkboard name, ignoring case', async () => {
    const core = new FakeCore()
    await core.workspaceCreate('Bio')
    await expect(core.workspaceCreate('bio')).rejects.toMatchObject({ code: 'name_taken' })
  })

  test('deleting the last tab leaves an Untitled tab', async () => {
    const core = new FakeCore()
    const ws = core.workspaceByName('Welcome')!
    const manifest = await core.tabDelete(ws.manifest.id, ws.manifest.tabs[0].id)
    expect(manifest.tabs).toHaveLength(1)
    expect(manifest.tabs[0].title).toBe('Untitled')
  })

  test('a save with an old rev is ignored and keeps the newer file', async () => {
    const core = new FakeCore()
    const ws = core.workspaceByName('Welcome')!
    const tab = ws.manifest.tabs[0].id
    const snap = { store: {}, schema: {} } as never
    await core.boardSave(ws.manifest.id, tab, snap, 5)
    const result = await core.boardSave(ws.manifest.id, tab, snap, 3)
    expect(result.rev).toBe(5)
  })

  test('rejects keymaps with a clash or a non-letter key', async () => {
    const core = new FakeCore()
    const s = await core.settingsGet()
    await expect(core.settingsSet({ ...s, keymap: { ...s.keymap, pen: 'v' } })).rejects.toMatchObject({
      code: 'invalid_input',
    })
    await expect(core.settingsSet({ ...s, keymap: { ...s.keymap, pen: '1' } })).rejects.toBeTruthy()
  })

  test('export is refused when its flag is off', async () => {
    const core = new FakeCore({ features: flagState('no-export').features })
    await expect(core.exportWrite('/x.png', new Uint8Array([1]))).rejects.toMatchObject({ code: 'feature_disabled' })
    const on = new FakeCore({ features: DEFAULT_FEATURES })
    await on.exportWrite('/x.png', new Uint8Array([1, 2]))
    expect(on.exports).toHaveLength(1)
  })

  test('export writes .png, .pdf and .docx to an absolute path, as the core does', async () => {
    const core = new FakeCore({ features: DEFAULT_FEATURES })
    for (const path of ['/a.png', '/b.PDF', '/Notes/Lecture notes.docx'])
      await core.exportWrite(path, new Uint8Array([1]))
    expect(core.exports.map((e) => e.path)).toEqual(['/a.png', '/b.PDF', '/Notes/Lecture notes.docx'])
    for (const path of ['/notes.txt', 'relative.docx']) {
      await expect(core.exportWrite(path, new Uint8Array([1]))).rejects.toMatchObject({ code: 'invalid_input' })
    }
  })

  test('a corrupt tab fails to load and its backup restores it', async () => {
    const core = new FakeCore()
    const ws = core.workspaceByName('Welcome')!
    const tab = ws.manifest.tabs[0].id
    await core.boardSave(ws.manifest.id, tab, { store: { a: 1 }, schema: {} } as never, 1)
    core.corrupt(ws.manifest.id, tab)
    await expect(core.boardLoad(ws.manifest.id, tab)).rejects.toMatchObject({ code: 'corrupt' })
    const [backup] = await core.boardBackups(ws.manifest.id, tab)
    const restored = await core.boardRestore(ws.manifest.id, tab, backup.id)
    expect(restored.tldraw).toEqual({ store: { a: 1 }, schema: {} })
    await expect(core.boardLoad(ws.manifest.id, tab)).resolves.toBeTruthy()
  })

  test('tab create, rename, duplicate and reorder keep the manifest consistent', async () => {
    const core = new FakeCore()
    const id = core.workspaceByName('Welcome')!.manifest.id
    const a = await core.tabCreate(id, 'Notes')
    const b = await core.tabCreate(id, 'Notes')
    expect(a.file).toBe('tabs/notes.board.json')
    expect(b.file).toBe('tabs/notes-2.board.json')
    const renamed = await core.tabRename(id, a.id, '  Lecture 1 ')
    expect(renamed.title).toBe('Lecture 1')
    await expect(core.tabRename(id, a.id, 'a/b')).rejects.toBeTruthy()
    const copy = await core.tabDuplicate(id, a.id)
    expect(copy.title).toBe('Lecture 1 copy')
    const { tabs } = await core.workspaceOpen(id)
    expect(tabs.map((t) => t.id).indexOf(copy.id)).toBe(tabs.map((t) => t.id).indexOf(a.id) + 1)
    const reversed = [...tabs].reverse().map((t) => t.id)
    const next = await core.workspaceUpdate(id, { tabOrder: reversed, lastTabId: b.id })
    expect(next.tabs.map((t) => t.id)).toEqual(reversed)
    expect(next.lastTabId).toBe(b.id)
    await expect(core.workspaceUpdate(id, { tabOrder: reversed.slice(1) })).rejects.toMatchObject({
      code: 'invalid_input',
    })
    await expect(core.tabRename(id, 't_missing', 'x')).rejects.toMatchObject({ code: 'not_found' })
  })

  test('renaming an inkboard checks the name; deleting a tab moves the last tab on', async () => {
    const core = new FakeCore()
    const id = core.workspaceByName('Welcome')!.manifest.id
    await core.workspaceCreate('Bio')
    await expect(core.workspaceUpdate(id, { name: 'BIO' })).rejects.toMatchObject({ code: 'name_taken' })
    expect((await core.workspaceUpdate(id, { name: 'Home' })).name).toBe('Home')
    const t = await core.tabCreate(id)
    await core.workspaceUpdate(id, { lastTabId: t.id })
    const after = await core.tabDelete(id, t.id)
    expect(after.lastTabId).toBe(after.tabs[0].id)
    await expect(core.workspaceOpen('w_missing')).rejects.toMatchObject({ code: 'not_found' })
  })

  test('an external write bumps the rev and tells listeners', async () => {
    const core = new FakeCore()
    const ws = core.workspaceByName('Welcome')!
    const tab = ws.manifest.tabs[0].id
    const heard: unknown[] = []
    const off = await core.listen('board-changed', (p) => heard.push(p))
    core.externalWrite(ws.manifest.id, tab, { store: {}, schema: {} } as never)
    off()
    core.externalWrite(ws.manifest.id, tab, { store: {}, schema: {} } as never)
    expect(heard).toEqual([{ workspaceId: ws.manifest.id, tabId: tab, rev: 1 }])
    expect(core.board(ws.manifest.id, tab)!.rev).toBe(2)
  })

  test('a settings save from the UI keeps the last inkboard the core remembered', async () => {
    const core = new FakeCore()
    const stale = await core.settingsGet()
    await core.workspaceOpen(core.workspaceByName('Welcome')!.manifest.id)
    const next = await core.settingsSet({ ...stale, tourSeen: true })
    expect(next.lastWorkspace).toBe('Welcome')
  })

  test('recent inkboards: newest first, capped at 8, deduped, kept across settings saves, cleared', async () => {
    const core = new FakeCore()
    const welcome = core.workspaceByName('Welcome')!.manifest.id
    const ids: string[] = []
    for (let n = 0; n < 9; n++) ids.push((await core.workspaceCreate(`Board ${n}`)).id)
    for (const id of ids) await core.workspaceOpen(id)
    await core.workspaceOpen(ids[3])
    let view = await core.settingsGet()
    expect(view.recentWorkspaces).toHaveLength(8)
    expect(view.recentWorkspaces.slice(0, 3)).toEqual([ids[3], ids[8], ids[7]])
    expect(view.recentWorkspaces).not.toContain(welcome)
    expect(new Set(view.recentWorkspaces).size).toBe(8)

    const stale = await core.settingsGet()
    await core.workspaceOpen(welcome)
    view = await core.settingsSet({ ...stale, tourSeen: true })
    expect(view.recentWorkspaces[0]).toBe(welcome)

    core.clearRecent()
    expect((await core.settingsGet()).recentWorkspaces).toEqual([])
  })

  test('opening an unknown inkboard leaves the recent list alone', async () => {
    const core = new FakeCore()
    await core.workspaceOpen(core.workspaceByName('Welcome')!.manifest.id)
    await expect(core.workspaceOpen('w_missing')).rejects.toMatchObject({ code: 'not_found' })
    expect((await core.settingsGet()).recentWorkspaces).toHaveLength(1)
  })

  test('saved flag overrides apply on the next launch, not now', async () => {
    const core = new FakeCore()
    const s = await core.settingsGet()
    await core.settingsSet({ ...s, features: { chat: false } })
    expect((await core.settingsGet()).effectiveFeatures.chat).toBe(true)
    expect(core.featuresAfterRestart()).toMatchObject({ chat: false, mcpCanvasTools: false })
  })

  test('choosing a new notes folder starts it with a fresh Welcome', async () => {
    const core = new FakeCore()
    await core.workspaceCreate('Bio')
    const s = await core.settingsGet()
    await core.settingsSet({ ...s, rootFolder: '/Users/you/Other' })
    expect((await core.workspaceList()).map((w) => w.name)).toEqual(['Welcome'])
  })

  test('pickers, logs and reveal behave like the real core', async () => {
    const core = new FakeCore()
    expect(await core.pickFolder()).toBe(core.nextFolder)
    expect(await core.pickSavePath('Board.png')).toBe('/Users/you/Desktop/Board.png')
    await core.logWrite('warn', 'hello')
    expect(core.logs).toEqual([{ level: 'warn', message: 'hello' }])
    await expect(core.revealInFinder('w_missing')).rejects.toMatchObject({ code: 'not_found' })
  })

  test('reads its setup from the page URL', () => {
    expect(fakeOptionsFromUrl('?flags=no-chat&tour=seen&root=missing')).toEqual({
      features: flagState('no-chat').features,
      tourSeen: true,
      rootOk: false,
    })
    expect(fakeOptionsFromUrl('')).toMatchObject({ tourSeen: false, rootOk: true })
  })
})
