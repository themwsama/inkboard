// Import video (01 §11, 06): the dialog, its steps, notes on a new tab, failures with Retry, and Cancel.
import { expect, test } from './app'

const LINK = 'https://www.youtube.com/watch?v=capCapCap01'

function dialog(page: import('@playwright/test').Page) {
  return page.getByTestId('import-dialog')
}

async function openImport(page: import('@playwright/test').Page) {
  await page.getByTestId('import-video').click()
  await expect(dialog(page)).toBeVisible()
}

test('notes from a video open on a new tab with the caption and a toast', async ({ app, page }) => {
  await app.open()
  const tabsBefore = await app.tabs().count()
  await openImport(page)
  await expect(dialog(page).getByRole('checkbox', { name: 'Write notes onto lined sheets' })).toBeChecked()
  await expect(dialog(page).getByRole('checkbox', { name: 'Keep context for chat questions' })).toBeChecked()
  await dialog(page).getByRole('textbox', { name: 'YouTube link' }).fill(LINK)
  await dialog(page).getByTestId('import-start').click()
  const steps = dialog(page).getByRole('list', { name: 'Steps' }).getByRole('listitem')
  await expect(steps).toHaveText([
    'Fetching title and chapters',
    'Getting transcript',
    /Extracting keyframes/,
    'Claude Code is writing notes',
  ])
  await expect(dialog(page)).toHaveCount(0, { timeout: 10_000 })
  await expect(page.getByRole('status').filter({ hasText: 'Notes ready · context.md saved for chat' })).toBeVisible()
  await expect(app.tabs()).toHaveCount(tabsBefore + 1)
  await expect(app.activeTab()).toContainText('Video: Entropy explained')
  await expect(page.getByText('Imported from YouTube · context saved for chat')).toBeVisible()
  await expect.poll(() => app.shapeCount('sheet')).toBeGreaterThan(0)
  expect(await app.fake((f) => f.video.imports[0].request)).toEqual({ url: LINK, writeNotes: true, keepContext: true })
  expect(app.errors).toEqual([])
})

test('without notes only the context is saved', async ({ app, page }) => {
  await app.open()
  const tabsBefore = await app.tabs().count()
  await page.keyboard.press('Meta+Shift+i')
  await expect(dialog(page)).toBeVisible()
  await dialog(page).getByRole('checkbox', { name: 'Write notes onto lined sheets' }).click()
  await dialog(page).getByRole('checkbox', { name: 'Keep context for chat questions' }).click()
  await dialog(page).getByRole('textbox', { name: 'YouTube link' }).fill('youtu.be/capCapCap01')
  await dialog(page).getByRole('textbox', { name: 'YouTube link' }).press('Enter')
  await expect(page.getByRole('status').filter({ hasText: 'Context saved for chat' })).toBeVisible()
  await expect(app.tabs()).toHaveCount(tabsBefore)
  expect(await app.fake((f) => f.video.imports[0].request)).toMatchObject({ writeNotes: false, keepContext: false })
})

test('a link that is not YouTube is refused inline', async ({ app, page }) => {
  await app.open()
  await openImport(page)
  const field = dialog(page).getByRole('textbox', { name: 'YouTube link' })
  await field.fill('https://vimeo.com/12345')
  await dialog(page).getByTestId('import-start').click()
  await expect(dialog(page).getByRole('alert')).toHaveText('Paste a YouTube link')
  expect(await app.fake((f) => f.video.imports.length)).toBe(0)
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
})

test('a failed step shows its reason and Retry resumes the job', async ({ app, page }) => {
  await app.open()
  await app.fake((f) => {
    f.video.failNext = { step: 'transcript', reason: 'No captions, and speech-to-text is turned off' }
  })
  await openImport(page)
  await dialog(page).getByRole('checkbox', { name: 'Write notes onto lined sheets' }).click()
  await dialog(page).getByRole('textbox', { name: 'YouTube link' }).fill(LINK)
  await dialog(page).getByTestId('import-start').click()
  const failed = dialog(page).locator('[data-state="failed"]')
  await expect(failed).toContainText('Getting transcript')
  await expect(failed).toContainText('No captions, and speech-to-text is turned off')
  await expect(dialog(page).locator('[data-state="done"]')).toHaveText(['Fetching title and chapters'])
  await failed.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Context saved for chat' })).toBeVisible()
})

test('a restricted video fails at the first step', async ({ app, page }) => {
  await app.open()
  await openImport(page)
  await dialog(page).getByRole('textbox', { name: 'YouTube link' }).fill('https://youtu.be/privateVid1')
  await dialog(page).getByTestId('import-start').click()
  await expect(dialog(page).locator('[data-state="failed"]')).toContainText(
    "This video can't be downloaded (private or restricted)",
  )
})

test('Cancel stops a running import and closes the dialog', async ({ app, page }) => {
  await app.open()
  await openImport(page)
  await dialog(page).getByRole('textbox', { name: 'YouTube link' }).fill('https://youtu.be/slowVideo01')
  await dialog(page).getByTestId('import-start').click()
  // slowVideo01 holds at its frames step, so the row's label can be read before the job moves on.
  await expect(dialog(page).locator('[data-state="active"]')).toHaveText('Extracting keyframes (18 min → 36 frames)')
  await expect(dialog(page).getByTestId('import-start')).toBeDisabled()
  await dialog(page).getByTestId('import-cancel').click()
  await expect(dialog(page)).toHaveCount(0)
  await expect.poll(() => app.fake((f) => f.video.imports.length)).toBe(1)
  // The job ended: a new import starts fresh.
  await openImport(page)
  await expect(dialog(page).getByRole('list', { name: 'Steps' })).toHaveCount(0)
})

test('Esc hides the dialog and a running import keeps going until Cancel', async ({ app, page }) => {
  await app.open()
  await openImport(page)
  await dialog(page).getByRole('textbox', { name: 'YouTube link' }).fill('https://youtu.be/slowVideo01')
  await dialog(page).getByTestId('import-start').click()
  await expect(dialog(page).locator('[data-state="active"]')).toBeVisible()
  await dialog(page).getByTestId('import-cancel').focus()
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await openImport(page)
  await expect(dialog(page).locator('[data-state="active"]')).toHaveText('Extracting keyframes (18 min → 36 frames)')
  await expect(dialog(page).getByTestId('import-start')).toBeDisabled()
  await dialog(page).getByTestId('import-cancel').click()
  await expect(dialog(page)).toHaveCount(0)
})

test('offline, the import is disabled with "Needs internet"', async ({ app, page, context }) => {
  await app.open()
  await context.setOffline(true)
  await expect(page.getByTestId('import-video')).toBeDisabled()
  await expect(page.getByRole('button', { name: /Needs internet/ })).toBeVisible()
  await context.setOffline(false)
  await expect(page.getByTestId('import-video')).toBeEnabled()
})

test('on a video notes tab chat suggests questions about the video', async ({ app, page }) => {
  await app.open()
  await openImport(page)
  await dialog(page).getByRole('textbox', { name: 'YouTube link' }).fill(LINK)
  await dialog(page).getByTestId('import-start').click()
  await expect(app.activeTab()).toContainText('Video: Entropy explained', { timeout: 10_000 })
  const suggestions = page.getByTestId('chat-panel').locator('.ib-chip-suggest')
  await expect(suggestions).toHaveText(['Summarize the video', 'What did the video say about …'])
  await suggestions.nth(1).click()
  await expect(page.getByTestId('chat-panel').getByRole('textbox', { name: 'Message' })).toHaveValue(
    'What did the video say about ',
  )
  expect(await app.fake((f) => f.agents.sent.length)).toBe(0)
})
