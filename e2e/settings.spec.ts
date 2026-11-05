import { expect, test } from './app'

test.beforeEach(async ({ app, page }) => {
  await app.open()
  await app.ready()
  await page.getByTestId('open-settings').click()
})

test('remapping a tool key updates the toolbar and the shortcut', async ({ app, page }) => {
  await page.getByTestId('settings-keyboard').click()
  await page.getByTestId('key-pen').click()
  await expect(page.getByTestId('key-pen')).toHaveText('Press a key…')
  await page.keyboard.press('q')
  await expect(page.getByTestId('key-pen')).toHaveText('Q')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('tool-pen')).toHaveAccessibleName('Pen (Q)')
  await page.keyboard.press('q')
  await expect.poll(() => app.tool()).toBe('draw')
  await expect.poll(() => app.fake((f) => f.settingsGet().then((s) => s.keymap.pen))).toBe('q')
})

test('Esc cancels recording and reset restores the default keys', async ({ page }) => {
  await page.getByTestId('settings-keyboard').click()
  await page.getByTestId('key-text').click()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('key-text')).toHaveText('T')
  await page.getByTestId('key-text').click()
  await page.keyboard.press('y')
  await expect(page.getByTestId('key-text')).toHaveText('Y')
  await page.getByTestId('keys-reset').click()
  await expect(page.getByTestId('key-text')).toHaveText('T')
})

test('board color and pattern apply to the open inkboard', async ({ app, page }) => {
  await page.getByTestId('settings-board').click()
  await page.getByTestId('preset-bg-3').click()
  await page.getByTestId('pattern-grid').click()
  const board = page.getByTestId('board')
  await expect(board).toHaveClass(/ib-board-grid/)
  await expect(board).toHaveAttribute('style', /--ib-board: var\(--bg-3\)/)
  await expect
    .poll(() => app.fake((f) => f.workspaceByName('Welcome')!.manifest.board))
    .toMatchObject({ background: 'bg-3', pattern: 'grid' })
})

test('a feature toggle says it applies after a restart', async ({ page }) => {
  await page.getByTestId('settings-general').click()
  const toggle = page.getByTestId('feature-search')
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await expect(page.getByText('Restart Inkboard to apply')).toBeVisible()
  await toggle.click()
  await expect(page.getByText('Restart Inkboard to apply')).toHaveCount(0)
})

test('choosing a notes folder with no inkboards closes the open one', async ({ app, page }) => {
  await app.fake((f) => f.emptyFolders.add('/Users/test/Empty'))
  const field = page.getByRole('textbox', { name: 'Notes folder' })
  await field.fill('/Users/test/Empty')
  await field.press('Enter')
  await page.keyboard.press('Escape')
  await expect(page.getByText('No inkboard is open')).toBeVisible()
  await expect(page.getByTestId('board')).toHaveCount(0)
})

test('a board change that fails to save is undone and reported', async ({ app, page }) => {
  await page.getByTestId('settings-board').click()
  await expect(page.getByTestId('preset-bg-1')).toHaveAttribute('aria-checked', 'true')
  await app.fake((f) => {
    f.workspaceUpdate = async () => {
      throw { code: 'io', message: 'Could not write workspace.json' }
    }
  })
  await page.getByTestId('preset-bg-3').click()
  await expect(page.getByRole('status').filter({ hasText: 'Could not write workspace.json' })).toBeVisible()
  await expect(page.getByTestId('preset-bg-3')).toHaveAttribute('aria-checked', 'false')
  await expect(page.getByTestId('preset-bg-1')).toHaveAttribute('aria-checked', 'true')
})

test('a key change that fails to save is reported', async ({ app, page }) => {
  await page.getByTestId('settings-keyboard').click()
  await app.fake((f) => {
    f.settingsSet = async () => {
      throw { code: 'io', message: 'Could not save settings' }
    }
  })
  await page.getByTestId('key-pen').click()
  await page.keyboard.press('q')
  await expect(page.getByRole('status').filter({ hasText: 'Could not save settings' })).toBeVisible()
})
