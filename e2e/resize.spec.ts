import { MIN_SHEET_W } from '../src/app/constants'
import { expect, test, type App } from './app'

/** Selects the first sheet at 50% zoom, so its bottom corners are on screen. */
async function selectFirstSheet(app: App) {
  await app.editor((e) => {
    const sheet = e.getCurrentPageShapes().find((s) => s.type === 'sheet')!
    e.setCamera({ x: 48, y: 48, z: 0.5 })
    e.select(sheet.id)
  })
}

test.beforeEach(async ({ app, page }) => {
  await app.open()
  await page.getByTestId('new-tab').click()
  await app.ready()
})

test('a sheet resizes from a corner and keeps its page ratio', async ({ app }) => {
  await selectFirstSheet(app)
  const [before] = await app.sheetBounds()
  const corner = { x: before.x + before.w, y: before.y + before.h }
  await app.drag([corner, { x: corner.x - 200, y: corner.y - 40 }])
  const [after] = await app.sheetBounds()
  expect(after.w).toBeLessThan(before.w)
  expect(after.h / after.w).toBeCloseTo(before.h / before.w, 2)
  expect(after.x).toBeCloseTo(before.x, 0)
  expect(after.y).toBeCloseTo(before.y, 0)
})

test('a sheet stops at its minimum width', async ({ app }) => {
  await selectFirstSheet(app)
  const [before] = await app.sheetBounds()
  const corner = { x: before.x + before.w, y: before.y + before.h }
  await app.drag([corner, { x: before.x + 20, y: before.y + 20 }])
  const [after] = await app.sheetBounds()
  expect(after.w).toBeCloseTo(MIN_SHEET_W, 0)
})

test('one resize is one undo step', async ({ app, page }) => {
  await selectFirstSheet(app)
  const [before] = await app.sheetBounds()
  const corner = { x: before.x + before.w, y: before.y + before.h }
  await app.drag([corner, { x: corner.x - 100, y: corner.y }, { x: corner.x - 300, y: corner.y }])
  await page.keyboard.press('Meta+z')
  const [after] = await app.sheetBounds()
  expect(after.w).toBeCloseTo(before.w, 0)
})
