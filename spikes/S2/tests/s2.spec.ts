import { expect, test, type Page } from '@playwright/test'
import { sheetRect } from './helpers'

const LONG =
  'Entropy is a measure of how many microscopic arrangements match the same macroscopic state, and the second law says it never decreases in an isolated system. '.repeat(14)

/** Typed sequence of mixed blocks. Returns the plain text we expect to see. */
async function typeBlock(page: Page, n: number) {
  const k = page.keyboard
  await k.type(`# Section ${n}`)
  await k.press('Enter')
  for (const it of ['first bullet', 'second bullet', 'third bullet']) {
    await k.type(it === 'first bullet' ? `- ${it} ${n}` : `${it} ${n}`)
    await k.press('Enter')
  }
  await k.press('Enter')
  for (const it of ['one', 'two', 'three']) {
    await k.type(it === 'one' ? `1. ${it} ${n}` : `${it} ${n}`)
    await k.press('Enter')
  }
  await k.press('Enter')
  await k.type(`P${n} ${LONG}`)
  await k.press('Enter')
  return `Section ${n}` + ['first bullet', 'second bullet', 'third bullet', 'one', 'two', 'three'].map((s) => `${s} ${n}`).join('') + `P${n} ${LONG}`
}

const norm = (s: string) => s.replace(/\s+/g, '')
function diff(a: string, b: string) {
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  return i === a.length && i === b.length ? 'equal' : `@${i}/${a.length}vs${b.length} got "${a.slice(i - 30, i + 40)}" want "${b.slice(i - 30, i + 40)}"`
}

async function chainText(page: Page) {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll('.paper'))
      .sort((a, b) => Number((a as HTMLElement).dataset.sheetIndex) - Number((b as HTMLElement).dataset.sheetIndex))
      .map((p) => (p.querySelector('.tiptap') as HTMLElement).innerText)
      .join(''),
  )
}

const sheetCount = (page: Page) => page.locator('.paper').count()

test('3+ pages of mixed content flow across chained sheets, then underflow', async ({ page }) => {
  test.setTimeout(600_000)
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message))
  page.on('console', (m) => (m.type() === 'error' || m.text().startsWith('HANDOFF')) && console.log('CONSOLE', m.text().slice(0, 300)))
  await page.goto('/?spike=s2')
  await page.locator('.paper .tiptap').first().waitFor()
  const r = (await sheetRect(page))!
  await page.mouse.click(r.x + 300, r.y + 120)
  await page.waitForTimeout(100)
  console.log('after click', JSON.stringify(await page.evaluate(() => ({ editing: (window as any).editor.getEditingShapeId(), active: document.activeElement?.className }))))
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Backspace')

  let expected = ''
  let blocks = 0
  while ((await sheetCount(page)) < 4 && blocks < 12) {
    expected += await typeBlock(page, ++blocks)
  }
  console.log('--- END')
  await page.keyboard.type('END')
  expected += 'END'
  const count = await sheetCount(page)
  const state = await page.evaluate(() => {
    const ed = (window as any).editor
    const sheets = ed.getCurrentPageShapes().filter((s: any) => s.type === 'sheet').sort((a: any, b: any) => a.props.index - b.props.index)
    const editing = ed.getEditingShapeId()
    return { editingIndex: sheets.findIndex((s: any) => s.id === editing), last: sheets.length - 1, sel: document.getSelection()?.anchorNode?.textContent }
  })
  console.log(`blocks typed: ${blocks}, sheets: ${count}, editing sheet index ${state.editingIndex}/${state.last}`)
  expect(count).toBeGreaterThanOrEqual(4) // 3+ full pages plus the one being filled
  expect(state.editingIndex).toBe(state.last) // caret followed the overflow
  expect(state.sel).toContain('END')
  console.log('DIFF1', diff(norm(await chainText(page)), norm(expected)))
  expect(norm(await chainText(page))).toBe(norm(expected))

  // Typing latency with 5 sheets in the chain: keydown -> next frame.
  await page.keyboard.press('Enter')
  while ((await sheetCount(page)) < 5) expected += await typeBlock(page, ++blocks)
  const lat = await page.evaluate(async () => {
    // Sync = input handling (ProseMirror transaction, onUpdate, store write, re-flow measure).
    // Frame = sync start -> end of the next frame's rAF+style/layout (setTimeout after rAF).
    const sync: number[] = []
    const frame: number[] = []
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => requestAnimationFrame(() => r(null)))
      const t0 = performance.now()
      document.execCommand('insertText', false, 'x')
      sync.push(performance.now() - t0)
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)))
      frame.push(performance.now() - t0)
    }
    const stat = (a: number[]) => {
      const s = [...a].sort((x, y) => x - y)
      return { median: +s[30].toFixed(2), p95: +s[57].toFixed(2), max: +s[59].toFixed(2) }
    }
    return { sync: stat(sync), frame: stat(frame) }
  })
  console.log(`typing latency with 5 sheets: ${JSON.stringify(lat)}`)
  expect(lat.sync.p95).toBeLessThan(16)
  expected += 'x'.repeat(60)
  console.log('DIFF2', diff(norm(await chainText(page)), norm(expected)))
  expect(norm(await chainText(page))).toBe(norm(expected))

  // Underflow: delete most of sheet 1; content pulls back and the empty trailing sheet goes away.
  const before = await sheetCount(page)
  const r0 = (await sheetRect(page, 0))!
  await page.mouse.click(r0.x + 300, r0.y + 110)
  await page.waitForTimeout(100)
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Backspace')
  await page.waitForTimeout(200)
  const after = await sheetCount(page)
  console.log(`underflow: sheets ${before} -> ${after}`)
  expect(after).toBe(before - 1)
  const text = norm(await chainText(page))
  expect(norm(expected).endsWith(text)).toBe(true)
  const fill = await page.evaluate(() => {
    const p = document.querySelector('.paper[data-sheet-index="0"] .tiptap') as HTMLElement
    const last = p.lastElementChild as HTMLElement
    return last.offsetTop + last.offsetHeight
  })
  console.log(`sheet 1 filled to ${fill}px of 896`)
  expect(fill).toBeGreaterThan(700)
})
