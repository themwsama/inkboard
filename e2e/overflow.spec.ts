import { expect, test } from './app'

const KEY_HOLD_MS = 60
/** About three pages of single-line paragraphs: a page holds 56 lines. */
const THREE_PAGES = Array.from({ length: 150 }, (_, i) => `Line ${i + 1}`).join('\n')

test.beforeEach(async ({ app, page }) => {
  await app.open()
  await page.getByTestId('new-tab').click()
  await app.ready()
})

test('pasting three pages of text flows onto three sheets, and undo pulls it back', async ({ app, page }) => {
  await app.clickSheetLine(0)
  await app.pasteText(THREE_PAGES)
  await expect.poll(() => app.shapeCount('sheet')).toBe(3)

  const [a, b, c] = await app.sheetBounds()
  expect(b.x).toBe(a.x)
  expect(b.y).toBeGreaterThan(a.y + a.h)
  expect(c.y).toBeGreaterThan(b.y + b.h)
  await expect(await app.sheetWriting(2)).toContainText('Line 150')

  await page.keyboard.press('Meta+z')
  await expect.poll(() => app.shapeCount('sheet')).toBe(1)
  await expect(await app.sheetWriting(0)).not.toContainText('Line 1')
})

test('typing on past the last line moves the caret to a new sheet without losing keys', async ({ app, page }) => {
  await app.clickSheetLine(0)
  await app.pasteText(Array.from({ length: 55 }, (_, i) => `Row ${i + 1}`).join('\n'))
  await expect.poll(() => app.shapeCount('sheet')).toBe(1)
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await page.keyboard.type('# carried over')
  await expect.poll(() => app.shapeCount('sheet')).toBe(2)
  await expect((await app.sheetWriting(1)).locator('h1')).toHaveText('carried over')
})

test('deleting text on the first sheet pulls the next sheet back and removes the empty one', async ({ app, page }) => {
  await app.clickSheetLine(0)
  await app.pasteText(Array.from({ length: 60 }, (_, i) => `Row ${i + 1}`).join('\n'))
  await expect.poll(() => app.shapeCount('sheet')).toBe(2)
  await app.clickSheetLine(0)
  // Hold each key like a person would: back-to-back synthetic presses can outrun ProseMirror's
  // read of the DOM selection, so Backspace would delete fewer lines than were selected.
  const key = { delay: KEY_HOLD_MS }
  await page.keyboard.press('Meta+ArrowLeft', key)
  for (let i = 0; i < 6; i++) await page.keyboard.press('Shift+ArrowDown', key)
  await page.keyboard.press('Backspace', key)
  await expect.poll(() => app.shapeCount('sheet')).toBe(1)
  await expect(await app.sheetWriting(0)).toContainText('Row 60')
})
