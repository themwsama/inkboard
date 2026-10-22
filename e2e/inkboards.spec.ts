import { expect, test } from './app'

test.beforeEach(async ({ app }) => {
  await app.open()
})

test('⌘⇧N creates an inkboard with one "Tab 1" tab and opens it', async ({ app, page }) => {
  await page.keyboard.press('Meta+Shift+n')
  const dialog = page.getByTestId('new-inkboard-dialog')
  await dialog.getByRole('textbox', { name: 'Inkboard name' }).fill('Biology 201')
  await dialog.getByTestId('create-inkboard').click()
  await expect(dialog).toBeHidden()
  await expect(page.getByTestId('switcher')).toContainText('Biology 201')
  await expect(app.tabs()).toHaveCount(1)
  await expect(app.activeTab()).toContainText('Tab 1')
  await app.ready()
  expect(await app.fake((f) => f.workspaceByName('Biology 201')?.manifest.tabs.length)).toBe(1)
})

test('rejects a duplicate inkboard name', async ({ page }) => {
  await page.getByTestId('switcher').click()
  await page.getByTestId('new-inkboard').click()
  const dialog = page.getByTestId('new-inkboard-dialog')
  await dialog.getByRole('textbox', { name: 'Inkboard name' }).fill('Welcome')
  await dialog.getByTestId('create-inkboard').click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(dialog).toBeVisible()
})

test('switches inkboards from the switcher, with search', async ({ app, page }) => {
  await app.fake((f) => f.workspaceCreate('History'))
  await page.keyboard.press('Meta+o')
  await expect(page.getByTestId('switcher-item')).toHaveCount(2)
  await page.getByPlaceholder('Search inkboards').fill('hist')
  await expect(page.getByTestId('switcher-item')).toHaveCount(1)
  await page.getByPlaceholder('Search inkboards').press('Enter')
  await expect(page.getByTestId('switcher')).toContainText('History')
  await expect(page.getByTestId('window-title')).toHaveText('History — Tab 1')
  await app.ready()

  await page.getByTestId('switcher').click()
  await page.getByTestId('switcher-item').filter({ hasText: 'Welcome' }).click()
  await expect(page.getByTestId('window-title')).toHaveText('Welcome — Getting started')
})

test('asks for a notes folder when the root is missing', async ({ app, page }) => {
  await app.open({ rootMissing: true })
  const picker = page.getByTestId('root-picker')
  await expect(picker).toContainText('Choose a notes folder')
  await app.fake((f) => {
    f.nextFolder = '/Users/you/Notes'
  })
  await picker.getByTestId('choose-root').click()
  await expect(picker).toBeHidden()
  await app.ready()
  await expect(page.getByTestId('switcher')).toContainText('Welcome')
})
