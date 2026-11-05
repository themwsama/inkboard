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

test('the switcher opens whole, past the sidebar edge, without shifting the sidebar', async ({ page }) => {
  await page.getByTestId('switcher').click()
  await expect(page.getByPlaceholder('Search inkboards')).toBeFocused()
  const layout = await page.getByRole('dialog', { name: 'Inkboards' }).evaluate((pop) => {
    const sidebar = document.querySelector('[data-testid="sidebar"]') as HTMLElement
    const r = pop.getBoundingClientRect()
    const hit = document.elementFromPoint(r.right - 4, r.top + r.height / 2)
    return {
      pastEdge: r.right > sidebar.getBoundingClientRect().right,
      shifted: sidebar.scrollLeft + (sidebar.parentElement?.scrollLeft ?? 0),
      rightEdgeShows: !!hit && pop.contains(hit),
    }
  })
  expect(layout).toEqual({ pastEdge: true, shifted: 0, rightEdgeShows: true })
})

test('pressing Enter twice in New inkboard creates one inkboard', async ({ app, page }) => {
  await app.fake((f) => {
    const create = f.workspaceCreate.bind(f)
    const w = window as unknown as { __creates: number }
    w.__creates = 0
    f.workspaceCreate = async (name: string) => {
      w.__creates++
      await new Promise((r) => setTimeout(r, 300))
      return create(name)
    }
  })
  await page.keyboard.press('Meta+Shift+n')
  const input = page.getByRole('textbox', { name: 'Inkboard name' })
  await input.fill('Physics')
  await input.press('Enter')
  await input.press('Enter')
  await expect(page.getByTestId('new-inkboard-dialog')).toBeHidden()
  expect(await page.evaluate(() => (window as unknown as { __creates: number }).__creates)).toBe(1)
  await expect(page.getByTestId('switcher')).toContainText('Physics')
})

test('an inkboard that fails to open is reported', async ({ app, page }) => {
  await app.fake((f) => f.workspaceCreate('History'))
  await app.fake((f) => {
    f.workspaceOpen = async () => {
      throw { code: 'io', message: 'History is on a disk that is not connected' }
    }
  })
  await page.keyboard.press('Meta+o')
  await page.getByTestId('switcher-item').filter({ hasText: 'History' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'History is on a disk that is not connected' })).toBeVisible()
  await expect(page.getByTestId('switcher')).toContainText('Welcome')
})

test('File → Open Recent lists opened inkboards newest first and opens one from a menu action', async ({
  app,
  page,
}) => {
  const history = await app.fake((f) => f.workspaceCreate('History'))
  const welcome = await app.fake((f) => f.workspaceByName('Welcome')!.manifest.id)
  await page.keyboard.press('Meta+o')
  await page.getByTestId('switcher-item').filter({ hasText: 'History' }).click()
  await expect(page.getByTestId('window-title')).toHaveText('History — Tab 1')
  await app.ready()
  const recent = () => app.fake(async (f) => (await f.settingsGet()).recentWorkspaces)
  expect(await recent()).toEqual([history.id, welcome])

  await app.menu(`recent:${welcome}`)
  await expect(page.getByTestId('window-title')).toHaveText('Welcome — Getting started')
  await expect.poll(recent).toEqual([welcome, history.id])

  await app.menu('recent:w_gone')
  await expect(page.locator('.ib-toast')).toBeVisible()
  expect(await recent()).toEqual([welcome, history.id])
})
