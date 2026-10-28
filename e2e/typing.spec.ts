import { expect, test, type App } from './app'

const writing = (app: App) => app.page.getByTestId('sheet-writing').first()

test.beforeEach(async ({ app, page }) => {
  await app.open()
  await page.getByTestId('new-tab').click()
  await app.ready()
})

test('a click into a sheet types at the click point', async ({ app, page }) => {
  await app.clickSheetLine(0)
  await page.keyboard.type('first line')
  await app.clickSheetLine(5)
  await page.keyboard.type('sixth line')
  const paragraphs = writing(app).locator('.tiptap > p')
  await expect(paragraphs.first()).toHaveText('first line')
  await expect(paragraphs.nth(5)).toHaveText('sixth line')
})

test('"- " makes a bullet and Tab nests it', async ({ app, page }) => {
  await app.clickSheetLine(0)
  await page.keyboard.type('- one')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Tab')
  await page.keyboard.type('nested')
  await expect(writing(app).locator('ul > li')).toHaveCount(2)
  await expect(writing(app).locator('ul ul > li')).toHaveText('nested')
})

test('"# " makes a heading and "[] " a checklist that ticks', async ({ app, page }) => {
  await app.clickSheetLine(0)
  await page.keyboard.type('# Biology')
  await page.keyboard.press('Enter')
  await page.keyboard.type('[] read chapter 3')
  await expect(writing(app).locator('h1')).toHaveText('Biology')
  const item = writing(app).locator('li[data-checked]')
  await expect(item).toHaveAttribute('data-checked', 'false')
  await item.locator('input[type="checkbox"]').click()
  await expect(item).toHaveAttribute('data-checked', 'true')
})

test('"->" becomes an arrow', async ({ app, page }) => {
  await app.clickSheetLine(0)
  await page.keyboard.type('a -> b')
  await expect(writing(app).locator('p').first()).toHaveText('a → b')
})

test('⌘B bolds, and the size box steps to 14px', async ({ app, page }) => {
  await app.clickSheetLine(0)
  await page.keyboard.type('bold text')
  // ProseMirror's Mod key is ⌘ on macOS and Ctrl elsewhere.
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('ControlOrMeta+b')
  await expect(writing(app).locator('strong')).toHaveText('bold text')
  const size = page.getByTestId('fmt-size')
  await expect(size).toHaveValue('13')
  await page.getByRole('button', { name: 'Bigger (⌘⇧.)' }).click()
  await expect(size).toHaveValue('14')
  await expect(writing(app).locator('[style*="font-size"]').first()).toHaveCSS('font-size', '14px')
})

test('typing does not restart the save indicator animations', async ({ app, page }) => {
  await app.clickSheetLine(0)
  await page.evaluate(() => {
    const started: string[] = []
    ;(window as unknown as { __saveAnims: string[] }).__saveAnims = started
    const indicator = document.querySelector('[data-testid="save-indicator"]')!
    indicator.addEventListener('animationstart', (e) => started.push((e as AnimationEvent).animationName))
  })
  await page.keyboard.type('each key saves', { delay: 20 })
  await expect(page.getByTestId('save-indicator')).toHaveText('Saved')
  expect(await page.evaluate(() => (window as unknown as { __saveAnims: string[] }).__saveAnims)).toEqual([])
})

test('typing is saved to the tab file', async ({ app, page }) => {
  await app.clickSheetLine(0)
  await page.keyboard.type('saved words')
  await expect(page.getByTestId('save-indicator')).toHaveText('Saved')
  await expect
    .poll(() =>
      app.fake((f) => {
        const ws = f.workspaceByName('Welcome')!
        const tab = ws.manifest.tabs[1]
        return JSON.stringify(f.board(ws.manifest.id, tab.id)?.tldraw ?? null)
      }),
    )
    .toContain('saved words')
})

test('one undo step per typing burst', async ({ app, page }) => {
  await app.clickSheetLine(0)
  await page.keyboard.type('first burst')
  await page.waitForTimeout(1100)
  await page.keyboard.type(' second')
  await page.keyboard.press('Meta+z')
  await expect(writing(app).locator('p').first()).toHaveText('first burst')
})

test('the format bar stays inside the canvas', async ({ app, page }) => {
  await app.clickSheetLine(0)
  await page.keyboard.type('# Notes')
  await page.keyboard.press(process.platform === 'darwin' ? 'Shift+Meta+ArrowLeft' : 'Shift+Home')
  // Pan so the heading sits at the canvas's top-left corner: no room above it, none to its left.
  await app.editor((e) => {
    const sheet = e.getCurrentPageShapes().find((s) => s.type === 'sheet')!
    e.setCamera({ x: -sheet.x - 60, y: -sheet.y - 90, z: 1 })
  })
  const bar = page.getByTestId('formatbar')
  await expect(bar).toBeVisible()
  const canvas = (await page.getByTestId('board').boundingBox())!
  await expect
    .poll(async () => {
      const b = (await bar.boundingBox())!
      return b.x >= canvas.x && b.y >= canvas.y && b.x + b.width <= canvas.x + canvas.width
    })
    .toBe(true)
})
