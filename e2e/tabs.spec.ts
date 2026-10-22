import { expect, test } from './app'

test.beforeEach(async ({ app }) => {
  await app.open()
})

test('creates a tab with the button and with ⌘T', async ({ app, page }) => {
  await page.getByTestId('new-tab').click()
  await expect(app.tabs()).toHaveCount(2)
  await expect(app.activeTab()).toContainText('Untitled')
  await app.ready()
  await page.keyboard.press('Meta+t')
  await expect(app.tabs()).toHaveCount(3)
})

test('renames a tab inline: Enter saves, Esc cancels', async ({ app, page }) => {
  await app.activeTab().dblclick()
  const input = page.getByRole('textbox', { name: 'Tab name' })
  await input.fill('Lecture 1')
  await input.press('Enter')
  await expect(app.activeTab()).toContainText('Lecture 1')
  await expect(page.getByTestId('window-title')).toHaveText('Welcome — Lecture 1')

  await app.activeTab().dblclick()
  await page.getByRole('textbox', { name: 'Tab name' }).fill('Nope')
  await page.getByRole('textbox', { name: 'Tab name' }).press('Escape')
  await expect(app.activeTab()).toContainText('Lecture 1')
})

test('deletes a tab from the right-click menu after confirming', async ({ app, page }) => {
  await page.getByTestId('new-tab').click()
  await expect(app.tabs()).toHaveCount(2)
  await app.tabs().nth(1).click({ button: 'right' })
  await page.getByTestId('tab-delete').click()
  await expect(page.getByTestId('confirm-dialog')).toContainText('Delete tab "Untitled"? Its file moves to the Trash.')
  await page.getByTestId('confirm-ok').click()
  await expect(app.tabs()).toHaveCount(1)
  await expect(app.activeTab()).toContainText('Getting started')
})

test('deleting the last tab leaves an Untitled tab', async ({ app, page }) => {
  await app.activeTab().click({ button: 'right' })
  await page.getByTestId('tab-delete').click()
  await page.getByTestId('confirm-ok').click()
  await expect(app.tabs()).toHaveCount(1)
  await expect(app.activeTab()).toContainText('Untitled')
})

test('duplicates a tab next to the original', async ({ app, page }) => {
  await app.activeTab().click({ button: 'right' })
  await page.getByTestId('tab-duplicate').click()
  await expect(app.tabs()).toHaveCount(2)
  await expect(app.activeTab()).toContainText('Getting started copy')
  await app.ready()
  await expect(app.sheets()).toHaveCount(1)
})

test('⌘1–9 and ⌃Tab switch tabs', async ({ app, page }) => {
  await page.getByTestId('new-tab').click()
  await page.getByTestId('new-tab').click()
  await expect(app.tabs()).toHaveCount(3)
  await page.keyboard.press('Meta+1')
  await expect(app.activeTab()).toContainText('Getting started')
  await page.keyboard.press('Control+Tab')
  await expect(app.activeTab()).toHaveAttribute('data-tab-id', (await app.tabs().nth(1).getAttribute('data-tab-id'))!)
  await page.keyboard.press('Control+Shift+Tab')
  await expect(app.activeTab()).toContainText('Getting started')
})

test('a tab keeps its content when you come back to it', async ({ app, page }) => {
  await app.editor((e) => void e.createShape({ type: 'geo', x: 900, y: 100, props: { w: 100, h: 80 } }))
  await page.getByTestId('new-tab').click()
  await app.ready()
  // A new tab starts with one empty sheet (01 §5).
  await expect.poll(() => app.shapeCount('geo')).toBe(0)
  await expect(app.sheets()).toHaveCount(1)
  await page.keyboard.press('Meta+1')
  await app.ready()
  await expect.poll(() => app.shapeCount('geo')).toBe(1)
})
