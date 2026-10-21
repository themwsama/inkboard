import { expect, test } from '@playwright/test'
import { caretInfo, sheetRect, wordCenter } from './helpers'

test.beforeEach(async ({ page }) => {
  await page.goto('/?spike=s1')
  await page.locator('.paper .tiptap').first().waitFor()
})

async function expectCaretIn(page: any, word: string) {
  await page.waitForTimeout(50)
  const c = await caretInfo(page)
  expect(c.editing).toBe('shape:sheet1')
  const i = c.text.indexOf(word)
  expect(i, `caret node text "${c.text}"`).toBeGreaterThanOrEqual(0)
  expect(c.offset).toBeGreaterThanOrEqual(i)
  expect(c.offset).toBeLessThanOrEqual(i + word.length)
}

test('single mouse click in writing area places caret at the click point', async ({ page }) => {
  const p = await wordCenter(page, 'mike')
  await page.mouse.click(p.x, p.y)
  await expectCaretIn(page, 'mike')
  await page.keyboard.type('Z')
  const text = await page.locator('.paper .tiptap').first().innerText()
  expect(text).toMatch(/mi?Z?k?e?/) // inserted inside or at the edge of "mike"
  expect(text).toContain('Z')
  // a second single click elsewhere in the same sheet moves the caret natively
  const q = await wordCenter(page, 'golf')
  await page.mouse.click(q.x, q.y)
  await expectCaretIn(page, 'golf')
})

test('trackpad-style click with 2px jitter still places caret (no drag)', async ({ page }) => {
  const p = await wordCenter(page, 'quebec')
  await page.mouse.move(p.x, p.y)
  await page.mouse.down()
  await page.mouse.move(p.x + 2, p.y + 1)
  await page.mouse.up()
  await expectCaretIn(page, 'quebec')
})

test('margin press drags the sheet', async ({ page }) => {
  const before = await page.evaluate(() => (window as any).editor.getShape('shape:sheet1'))
  const r = (await sheetRect(page))!
  const x = r.x + 40
  const y = r.y + 500
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 50, y + 30, { steps: 5 })
  await page.mouse.move(x + 100, y + 60, { steps: 5 })
  await page.mouse.up()
  const after = await page.evaluate(() => (window as any).editor.getShape('shape:sheet1'))
  expect(Math.round(after.x - before.x)).toBe(100)
  expect(Math.round(after.y - before.y)).toBe(60)
  expect(await page.evaluate(() => (window as any).editor.getEditingShapeId())).toBeNull()
})

test('margin press while editing exits editing and drags', async ({ page }) => {
  const p = await wordCenter(page, 'alpha')
  await page.mouse.click(p.x, p.y)
  await expectCaretIn(page, 'alpha')
  const r = (await sheetRect(page))!
  await page.mouse.move(r.x + 40, r.y + 300)
  await page.mouse.down()
  await page.mouse.move(r.x + 140, r.y + 300, { steps: 8 })
  await page.mouse.up()
  const s = await page.evaluate(() => (window as any).editor.getShape('shape:sheet1'))
  expect(Math.round(s.x)).toBe(100)
  expect(await page.evaluate(() => (window as any).editor.getEditingShapeId())).toBeNull()
})

test('pen input (CDP pointerType pen) places caret', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'CDP pen events are Chromium only')
  const p = await wordCenter(page, 'sierra')
  const cdp = await page.context().newCDPSession(page)
  const base = { x: p.x, y: p.y, button: 'left' as const, clickCount: 1, pointerType: 'pen' as const, force: 0.5 }
  await cdp.send('Input.dispatchMouseEvent', { ...base, type: 'mouseMoved', button: 'none' })
  await cdp.send('Input.dispatchMouseEvent', { ...base, type: 'mousePressed' })
  await cdp.send('Input.dispatchMouseEvent', { ...base, type: 'mouseReleased' })
  await expectCaretIn(page, 'sierra')
})

test('click on canvas outside the sheet ends editing', async ({ page }) => {
  const p = await wordCenter(page, 'alpha')
  await page.mouse.click(p.x, p.y)
  const r = (await sheetRect(page))!
  await page.mouse.click(r.x + r.width + 100, r.y + 100)
  expect(await page.evaluate(() => (window as any).editor.getEditingShapeId())).toBeNull()
})
