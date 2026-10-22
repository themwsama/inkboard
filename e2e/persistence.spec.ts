import { expect, test } from './app'

test.beforeEach(async ({ app }) => {
  await app.open()
  await app.ready()
})

test('an edit is saved to the tab file and the title bar says Saved', async ({ app, page }) => {
  const saves = await app.fake((f) => f.saveCount)
  await app.editor((e) => void e.createShape({ type: 'geo', x: 1000, y: 100, props: { w: 100, h: 80 } }))
  await expect(page.getByTestId('save-indicator')).toHaveText('Saved')
  await expect.poll(() => app.fake((f) => f.saveCount)).toBeGreaterThan(saves)
  const stored = await app.fake((f) => {
    const ws = f.workspaceByName('Welcome')!
    const board = f.board(ws.manifest.id, ws.manifest.tabs[0].id)!
    return Object.values(board.tldraw!.store).filter((r) => (r as { type?: string }).type === 'geo').length
  })
  expect(stored).toBe(1)
})

test('a change written by another app merges in and says so', async ({ app, page }) => {
  await app.page.evaluate(() => {
    const e = window.__inkboardEditor!
    const fake = window.__inkboardFake!
    const ws = fake.workspaceByName('Welcome')!
    const tab = ws.manifest.tabs[0]
    const snapshot = e.store.getStoreSnapshot('document')
    const id = 'shape:fromdisk'
    const geo = { ...Object.values(snapshot.store).find((r) => r.typeName === 'shape')!, id, type: 'geo' }
    const added = {
      ...geo,
      x: 1200,
      y: 200,
      index: 'a9',
      props: e.getShapeUtil('geo').getDefaultProps(),
    }
    fake.externalWrite(ws.manifest.id, tab.id, { ...snapshot, store: { ...snapshot.store, [id]: added } } as never)
  })
  await expect.poll(() => app.shapeCount('geo')).toBe(1)
  await expect(page.getByText('Updated from disk')).toBeVisible()
})

test('a tab that cannot be read offers its backup and restores it', async ({ app, page }) => {
  await app.page.evaluate(async () => {
    const e = window.__inkboardEditor!
    const fake = window.__inkboardFake!
    await fake.workspaceCreate('Biology')
    const { manifest } = fake.workspaceByName('Biology')!
    const tab = manifest.tabs[0]
    fake.externalWrite(manifest.id, tab.id, e.store.getStoreSnapshot('document') as never)
    fake.corrupt(manifest.id, tab.id)
  })
  await page.getByTestId('switcher').click()
  await page.getByTestId('switcher-item').filter({ hasText: 'Biology' }).click()
  await expect(page.getByTestId('corrupt-tab')).toContainText("This tab couldn't be read")
  await page.getByTestId('restore-backup').click()
  await expect(page.getByTestId('corrupt-tab')).toHaveCount(0)
  await app.ready()
  await expect.poll(() => app.shapeCount('sheet')).toBeGreaterThan(0)
})
