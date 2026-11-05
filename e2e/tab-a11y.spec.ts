// Keyboard and focus behavior of tabs, menus and dialogs, and tab reordering (01 §4).
import type { Page } from '@playwright/test'
import { expect, test, type App } from './app'

test.beforeEach(async ({ app }) => {
  await app.open()
  await app.page.getByTestId('new-tab').click()
  await app.page.getByTestId('new-tab').click()
  await expect(app.tabs()).toHaveCount(3)
  await app.ready()
})

const titles = (page: Page) => page.getByTestId('tab').locator('.ib-tab-name').allTextContents()
const storedOrder = (app: App) => app.fake((f) => f.workspaceByName('Welcome')!.manifest.tabs.map((t) => t.title))

test('Tab stays inside a dialog', async ({ app, page }) => {
  await page.keyboard.press('Meta+Shift+n')
  const dialog = page.getByTestId('new-inkboard-dialog')
  await expect(dialog).toBeVisible()
  for (const key of ['Tab', 'Shift+Tab']) {
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press(key)
      expect(await dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true)
    }
  }
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  expect(app.errors).toEqual([])
})

test('Esc still closes a dialog whose focused control became disabled', async ({ page }) => {
  await page.keyboard.press('Meta+Shift+n')
  const dialog = page.getByTestId('new-inkboard-dialog')
  await expect(dialog.locator('input')).toBeFocused()
  await dialog.locator('input').evaluate((el: HTMLInputElement) => (el.disabled = true))
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
})

test('a closed menu returns focus to the tab it came from', async ({ app, page }) => {
  const tab = app.tabs().nth(1)
  await tab.focus()
  await tab.click({ button: 'right' })
  await expect(page.getByTestId('context-menu')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('context-menu')).toBeHidden()
  await expect(tab).toBeFocused()
})

test('Esc in the inkboard switcher returns focus to its button', async ({ page }) => {
  await page.getByTestId('switcher').click()
  await expect(page.getByPlaceholder('Search inkboards')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('switcher')).toBeFocused()
})

test('arrow keys, Home and End move between tabs; Space and Enter activate', async ({ app, page }) => {
  await app.tabs().first().focus()
  await page.keyboard.press('ArrowDown')
  await expect(app.tabs().nth(1)).toBeFocused()
  await expect(app.tabs().nth(2)).toHaveAttribute('aria-selected', 'true') // moving focus does not switch
  await page.keyboard.press('Space')
  await expect(app.tabs().nth(1)).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('End')
  await expect(app.tabs().nth(2)).toBeFocused()
  await page.keyboard.press('Home')
  await expect(app.tabs().first()).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(app.tabs().first()).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(app.tabs().first()).toHaveAttribute('aria-selected', 'true')
  // Roving tabindex: one tab stop.
  await expect(page.locator('[role="tab"][tabindex="0"]')).toHaveCount(1)
})

test('F2 renames the focused tab and focus returns to it', async ({ app, page }) => {
  const tab = app.tabs().nth(1)
  await tab.focus()
  await page.keyboard.press('F2')
  const input = page.getByRole('textbox', { name: 'Tab name' })
  await input.fill('Reading')
  await input.press('Enter')
  await expect(tab).toContainText('Reading')
  await expect(tab).toBeFocused()
})

test('Enter on the active tab starts a rename', async ({ app, page }) => {
  await app.activeTab().focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('textbox', { name: 'Tab name' })).toBeFocused()
})

test('dragging a tab reorders it and persists', async ({ app, page }) => {
  const before = await titles(page)
  const first = await app.tabs().first().boundingBox()
  const last = await app.tabs().nth(2).boundingBox()
  await page.mouse.move(first!.x + 20, first!.y + first!.height / 2)
  await page.mouse.down()
  await page.mouse.move(first!.x + 20, first!.y + first!.height + 10, { steps: 4 })
  await page.mouse.move(last!.x + 20, last!.y + last!.height - 2, { steps: 4 })
  await expect(page.locator('.ib-tab.is-drop-after')).toHaveCount(1)
  await page.mouse.up()
  const after = [before[1], before[2], before[0]]
  await expect.poll(() => titles(page)).toEqual(after)
  expect(await storedOrder(app)).toEqual(after)
  await expect(app.tabs().last()).not.toHaveAttribute('aria-selected', 'true') // a drag is not a click
})

test('Esc cancels a drag', async ({ app, page }) => {
  const before = await titles(page)
  const first = await app.tabs().first().boundingBox()
  const last = await app.tabs().nth(2).boundingBox()
  await page.mouse.move(first!.x + 20, first!.y + first!.height / 2)
  await page.mouse.down()
  await page.mouse.move(last!.x + 20, last!.y + last!.height - 2, { steps: 6 })
  await page.keyboard.press('Escape')
  await page.mouse.up()
  expect(await titles(page)).toEqual(before)
  expect(await storedOrder(app)).toEqual(before)
})

test('⌥⌘↑ and ⌥⌘↓ move the active tab', async ({ app, page }) => {
  const before = await titles(page)
  await app.activeTab().focus() // the last tab
  await page.keyboard.press('Alt+Meta+ArrowUp')
  await expect.poll(() => titles(page)).toEqual([before[0], before[2], before[1]])
  expect(await storedOrder(app)).toEqual([before[0], before[2], before[1]])
  await expect(app.activeTab()).toBeFocused()
  await page.keyboard.press('Alt+Meta+ArrowUp')
  await page.keyboard.press('Alt+Meta+ArrowUp') // already first: nothing happens
  await expect.poll(() => titles(page)).toEqual([before[2], before[0], before[1]])
  await page.keyboard.press('Alt+Meta+ArrowDown')
  await expect.poll(() => titles(page)).toEqual([before[0], before[2], before[1]])
})

test('the tab menu moves a tab down', async ({ app, page }) => {
  const before = await titles(page)
  await app.tabs().first().click({ button: 'right' })
  await expect(page.getByTestId('tab-move-up')).toHaveCount(0)
  await page.getByTestId('tab-move-down').click()
  await expect.poll(() => titles(page)).toEqual([before[1], before[0], before[2]])
})

test('a refused reorder rolls back and shows a toast', async ({ app, page }) => {
  const before = await titles(page)
  await app.fake((f) => {
    f.workspaceUpdate = () => Promise.reject({ code: 'io', message: 'Disk is full' })
  })
  await app.activeTab().focus()
  await page.keyboard.press('Alt+Meta+ArrowUp')
  await expect(page.locator('.ib-toast')).toContainText('Disk is full')
  await expect.poll(() => titles(page)).toEqual(before)
})
