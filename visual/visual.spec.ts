// Visual regression (09 §3): six key states, light and dark, against baselines from the design-system build.
// Soak tier only: `pnpm test:visual`, and `pnpm test:visual --update-snapshots` to re-approve after a design change.
import type { Page } from '@playwright/test'
import { expect, test } from '../e2e/app'

const shot = (page: Page, name: string) =>
  expect(page).toHaveScreenshot(`${name}.png`, {
    animations: 'disabled',
    caret: 'hide',
    maxDiffPixelRatio: 0.002,
    mask: [page.getByTestId('save-indicator')],
  })

test('the Welcome inkboard', async ({ app, page }) => {
  await app.open()
  await shot(page, 'welcome')
})

test('typing in a sheet with the format bar', async ({ app, page }) => {
  await app.open()
  await page.getByTestId('new-tab').click()
  await app.ready()
  await app.clickSheetLine(0)
  await page.keyboard.type('# Notes\n- first point\n- second point\nA line in bold')
  await page.keyboard.press('Shift+Meta+ArrowLeft')
  // ProseMirror reads a native selection change on the next selectionchange event; the bar shows once it has.
  await expect(page.getByTestId('formatbar')).toBeVisible()
  await page.keyboard.press('Meta+b')
  await expect(page.locator('[data-testid="sheet-writing"] strong')).toHaveText('A line in bold')
  await shot(page, 'typing')
})

test('the inkboard switcher', async ({ app, page }) => {
  await app.open()
  await page.getByTestId('switcher').click()
  await expect(page.getByTestId('switcher-item').first()).toBeVisible()
  await shot(page, 'switcher')
})

test('Settings', async ({ app, page }) => {
  await app.open()
  await page.getByTestId('open-settings').click()
  await expect(page.getByTestId('settings-general')).toBeVisible()
  await shot(page, 'settings')
})

test('the first tour step', async ({ app, page }) => {
  await app.open({ tour: true })
  await expect(page.getByTestId('tour')).toContainText('1 of 5')
  await shot(page, 'tour')
})

test('the notes folder picker', async ({ app, page }) => {
  await app.open({ rootMissing: true })
  await expect(page.getByTestId('root-picker')).toBeVisible()
  await shot(page, 'root-picker')
})
