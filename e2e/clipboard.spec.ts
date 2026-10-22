import { expect, test, type App } from './app'

test.use({ permissions: ['clipboard-read', 'clipboard-write'] })

async function addGeo(app: App) {
  await app.editor((e) => void e.createShape({ type: 'geo', x: 1000, y: 120, props: { w: 120, h: 90 } }))
}

/** Right-clicks a page point and returns the open context menu. */
async function rightClick(app: App, x: number, y: number) {
  const p = await app.toScreen(x, y)
  await app.page.mouse.click(p.x, p.y, { button: 'right' })
  return app.page.getByTestId('context-menu')
}

/** 50% zoom, so every point these tests use is on screen. */
async function zoomOut(app: App) {
  await app.editor((e) => void e.setCamera({ x: 48, y: 48, z: 0.5 }))
}

test.beforeEach(async ({ app }) => {
  await app.open()
  await app.ready()
  await zoomOut(app)
})

test('copies an item on one tab and pastes it on another', async ({ app, page }) => {
  await addGeo(app)
  await expect(await rightClick(app, 1060, 160)).toBeVisible()
  await page.getByTestId('ctx-copy').click()

  await page.getByTestId('new-tab').click()
  await app.ready()
  await expect.poll(() => app.shapeCount('geo')).toBe(0)
  await zoomOut(app)
  await rightClick(app, 1100, 300)
  await page.getByTestId('ctx-paste').click()
  await expect.poll(() => app.shapeCount('geo')).toBe(1)
})

test('⌘D duplicates the selection with an offset', async ({ app, page }) => {
  await addGeo(app)
  await app.editor((e) => void e.select(e.getCurrentPageShapes().find((s) => s.type === 'geo')!.id))
  await page.keyboard.press('Meta+d')
  await expect.poll(() => app.shapeCount('geo')).toBe(2)
  const xs = await app.editor((e) =>
    e
      .getCurrentPageShapes()
      .filter((s) => s.type === 'geo')
      .map((s) => s.x)
      .sort((a, b) => a - b),
  )
  expect(xs[1] - xs[0]).toBe(24)
})

test('the right-click menu duplicates and deletes an item', async ({ app, page }) => {
  await addGeo(app)
  await rightClick(app, 1060, 160)
  await page.getByTestId('ctx-duplicate').click()
  await expect.poll(() => app.shapeCount('geo')).toBe(2)
  await rightClick(app, 1060, 160)
  await page.getByTestId('ctx-delete').click()
  await expect.poll(() => app.shapeCount('geo')).toBe(1)
})

test('right-click on empty board offers paste and adds a lined sheet there', async ({ app, page }) => {
  const sheets = await app.shapeCount('sheet')
  const menu = await rightClick(app, 1400, 900)
  await expect(menu.getByTestId('ctx-paste')).toBeVisible()
  await expect(menu.getByTestId('ctx-copy')).toHaveCount(0)
  await page.getByTestId('ctx-add-sheet').click()
  await expect.poll(() => app.shapeCount('sheet')).toBe(sheets + 1)
})
