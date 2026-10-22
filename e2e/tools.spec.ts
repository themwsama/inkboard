import { expect, test } from './app'

test.beforeEach(async ({ app }) => {
  await app.open()
})

test('V/P/E/T/S/A/L switch tools and the toolbar shows the active one', async ({ app, page }) => {
  const cases: [string, string][] = [
    ['p', 'draw'],
    ['e', 'eraser'],
    ['t', 'text'],
    ['s', 'geo'],
    ['a', 'arrow'],
    ['l', 'sheet'],
    ['v', 'select'],
  ]
  for (const [key, tool] of cases) {
    await page.keyboard.press(key)
    await expect.poll(() => app.tool()).toBe(tool)
  }
  await page.keyboard.press('p')
  await expect(page.getByTestId('tool-pen')).toHaveAttribute('aria-pressed', 'true')
})

test('S cycles the shape kind while the shape tool is active', async ({ app, page }) => {
  const geo = () => app.editor((e) => e.getInstanceState().stylesForNextShape['tldraw:geo'])
  await page.keyboard.press('s')
  const first = await geo()
  await page.keyboard.press('s')
  await expect.poll(geo).not.toBe(first)
  await expect.poll(() => app.tool()).toBe('geo')
})

test('1–5 change the ink color', async ({ app, page }) => {
  const color = () => app.editor((e) => e.getInstanceState().stylesForNextShape['tldraw:color'] ?? 'black')
  await page.keyboard.press('2')
  await expect.poll(color).toBe('red')
  await page.keyboard.press('3')
  await expect.poll(color).toBe('blue')
  await page.keyboard.press('1')
  await expect.poll(color).toBe('black')
  await expect(page.getByTestId('swatch-black')).toHaveAttribute('aria-checked', 'true')
})

test('tool keys are inert while typing in a sheet', async ({ app, page }) => {
  await page.getByTestId('new-tab').click()
  await app.ready()
  await app.clickSheetLine(2)
  await expect.poll(() => app.editor((e) => e.getEditingShapeId())).not.toBeNull()
  await page.keyboard.type('pets 2')
  await expect.poll(() => app.tool()).toBe('select')
  await expect(page.getByTestId('sheet-writing').first()).toContainText('pets 2')
})

test('the shape picker picks a kind', async ({ app, page }) => {
  await page.getByTestId('tool-shape').click()
  await page.getByTestId('shape-diamond').click()
  await expect.poll(() => app.editor((e) => e.getInstanceState().stylesForNextShape['tldraw:geo'])).toBe('diamond')
})
