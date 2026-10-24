import { expect, test } from './app'

// Page points right of the first sheet (Letter width 816), on empty board. The chat panel is hidden
// so that board stays on screen at the test window width.
const FREE = { x: 900, y: 120 }

test.beforeEach(async ({ app }) => {
  await app.open()
  await app.hideChat()
})

test('draws a stroke, moves it, deletes it', async ({ app, page }) => {
  await page.keyboard.press('p')
  await app.drag([FREE, { x: FREE.x + 60, y: FREE.y + 30 }, { x: FREE.x + 120, y: FREE.y + 10 }])
  await expect.poll(() => app.shapeCount('draw')).toBe(1)

  await page.keyboard.press('v')
  const id = await app.editor((e) => e.getCurrentPageShapes().find((s) => s.type === 'draw')!.id)
  const before = await app.editor((e, sid) => e.getShape(sid as never)!.x, id)
  await app.editor((e, sid) => void e.select(sid as never), id)
  const center = await app.editor((e, sid) => {
    const { x, y } = e.getShapePageBounds(sid as never)!.center
    return { x, y }
  }, id)
  await app.drag([center, { x: center.x + 80, y: center.y + 40 }])
  await expect.poll(() => app.editor((e, sid) => e.getShape(sid as never)!.x, id)).toBeGreaterThan(before + 40)

  await page.keyboard.press('Backspace')
  await expect.poll(() => app.shapeCount('draw')).toBe(0)
})

test('undo and redo through the buttons and ⌘Z / ⌘⇧Z', async ({ app, page }) => {
  await page.keyboard.press('s')
  await app.drag([FREE, { x: FREE.x + 120, y: FREE.y + 90 }])
  await expect.poll(() => app.shapeCount('geo')).toBe(1)

  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => app.shapeCount('geo')).toBe(0)
  await page.getByRole('button', { name: 'Redo' }).click()
  await expect.poll(() => app.shapeCount('geo')).toBe(1)

  await page.keyboard.press('Meta+z')
  await expect.poll(() => app.shapeCount('geo')).toBe(0)
  await page.keyboard.press('Meta+Shift+z')
  await expect.poll(() => app.shapeCount('geo')).toBe(1)
})

test('adds a text item with the text tool', async ({ app, page }) => {
  await page.keyboard.press('t')
  const p = await app.toScreen(FREE.x, FREE.y)
  await page.mouse.click(p.x, p.y)
  await page.keyboard.type('Margin note')
  await page.keyboard.press('Escape')
  await expect.poll(() => app.shapeCount('text')).toBe(1)
})

test('the eraser removes a stroke', async ({ app, page }) => {
  await page.keyboard.press('p')
  await app.drag([FREE, { x: FREE.x + 100, y: FREE.y }])
  await expect.poll(() => app.shapeCount('draw')).toBe(1)
  await page.keyboard.press('e')
  await app.drag([
    { x: FREE.x + 50, y: FREE.y - 30 },
    { x: FREE.x + 50, y: FREE.y + 30 },
  ])
  await expect.poll(() => app.shapeCount('draw')).toBe(0)
})

test('L then a click adds a lined sheet', async ({ app, page }) => {
  await page.keyboard.press('l')
  const p = await app.toScreen(1000, 100)
  await page.mouse.click(p.x, p.y)
  await expect(app.sheets()).toHaveCount(2)
  await expect.poll(() => app.tool()).toBe('select')
})
