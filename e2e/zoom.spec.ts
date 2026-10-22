import { expect, test } from './app'

test.beforeEach(async ({ app }) => {
  await app.open()
})

test('⌘= ⌘- ⌘0 change the zoom label', async ({ page }) => {
  const label = page.getByTestId('zoom-pct')
  await expect(label).toHaveText('100%')
  await page.keyboard.press('Meta+Equal')
  await expect(label).not.toHaveText('100%')
  await page.keyboard.press('Meta+0')
  await expect(label).toHaveText('100%')
  await page.keyboard.press('Meta+Minus')
  await expect(label).not.toHaveText('100%')
})

test('the zoom buttons zoom and the menu resets', async ({ app, page }) => {
  await page.getByRole('button', { name: 'Zoom in' }).click()
  await expect.poll(() => app.editor((e) => e.getZoomLevel())).toBeGreaterThan(1)
  await app.menu('zoom-reset')
  await expect(page.getByTestId('zoom-pct')).toHaveText('100%')
})

test('wheel pans the canvas and nothing scrolls', async ({ app, page }) => {
  const before = await app.editor((e) => e.getCamera())
  const board = await page.getByTestId('board').boundingBox()
  await page.mouse.move(board!.x + board!.width - 40, board!.y + 200)
  await page.mouse.wheel(0, 300)
  await expect.poll(() => app.editor((e) => e.getCamera().y)).not.toBe(before.y)
  const scrolls = await page.evaluate(
    () =>
      [...document.querySelectorAll('*')].filter((el) => {
        const s = getComputedStyle(el)
        return el.scrollHeight > el.clientHeight + 1 && /(auto|scroll)/.test(s.overflowY) && el.clientHeight > 0
      }).length,
  )
  expect(scrolls).toBe(0)
})
