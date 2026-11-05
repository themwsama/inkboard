// Export Tab as PDF / PNG (01 §14): the save path comes first, repeats are ignored, an empty tab says so.
import { expect, test } from './app'

test.beforeEach(async ({ app }) => {
  await app.open()
})

test('an empty tab says "Nothing to export" and never asks where to save', async ({ app, page }) => {
  await page.keyboard.press('Meta+t')
  await app.ready()
  // A new tab starts with a sheet; clear it.
  await app.editor((e) => e.deleteShapes([...e.getCurrentPageShapeIds()]))
  await expect.poll(() => app.shapeCount()).toBe(0)
  await app.fake((f) => {
    const w = window as unknown as { __picks: number }
    w.__picks = 0
    const pick = f.pickSavePath.bind(f)
    f.pickSavePath = async (name: string) => {
      w.__picks++
      return pick(name)
    }
  })
  await app.menu('export-pdf')
  await expect(page.getByRole('status').filter({ hasText: 'Nothing to export' })).toBeVisible()
  await app.menu('export-png')
  expect(await page.evaluate(() => (window as unknown as { __picks: number }).__picks)).toBe(0)
  expect(await app.fake((f) => f.exports.length)).toBe(0)
})

test('a repeated export while the save dialog is open starts only one', async ({ app, page }) => {
  await app.fake((f) => {
    const w = window as unknown as { __picks: number }
    w.__picks = 0
    const pick = f.pickSavePath.bind(f)
    f.pickSavePath = async (name: string) => {
      w.__picks++
      await new Promise((r) => setTimeout(r, 400))
      return pick(name)
    }
  })
  await app.menu('export-pdf')
  await app.menu('export-pdf')
  await expect.poll(() => app.fake((f) => f.exports.length)).toBe(1)
  await expect(page.getByRole('status').filter({ hasText: 'Exported' })).toBeVisible()
  expect(await page.evaluate(() => (window as unknown as { __picks: number }).__picks)).toBe(1)
  expect(await app.fake((f) => f.exports.length)).toBe(1)
})
