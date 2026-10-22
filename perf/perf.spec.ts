// Perf smoke for the fast tier (09 §5): idle memory, tab switching and typing latency at 2× budget.
import type { CDPSession, Page } from '@playwright/test'
import { STORE_CACHE_SIZE } from '../src/app/constants'
import { expect, test } from '../e2e/app'

const MB = 1024 * 1024
const IDLE_HEAP_MB = 80
const TAB_SWITCH_GROWTH_MB = 15
const TAB_COUNT = 10
const SWITCHES = 50
/** 04 §9: < 16 ms input handling per keystroke; the fast tier allows 2×. */
const KEYSTROKE_BUDGET_MS = 16 * 2
const TAB_SWITCH_BUDGET_MS = 100 * 2
/** 09 §5.1: the long editing session runs 2 min in the fast tier. */
const EDIT_SESSION_MS = 2 * 60 * 1000
const EDIT_GROWTH_MB = 10
/** DOM counts "return to baseline"; a few nodes of slack absorb tldraw's hover and cursor state. */
const DOM_SLACK = 1.05
const WARM_UP_ROUNDS = 20

async function heapAfterGc(cdp: CDPSession) {
  await cdp.send('HeapProfiler.collectGarbage')
  const { usedSize } = await cdp.send('Runtime.getHeapUsage')
  return usedSize
}

async function cdpFor(page: Page) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('HeapProfiler.enable')
  return cdp
}

async function domCounts(cdp: CDPSession) {
  await cdp.send('HeapProfiler.collectGarbage')
  const { nodes, jsEventListeners } = await cdp.send('Memory.getDOMCounters')
  return { nodes, listeners: jsEventListeners }
}

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

test('idle JS heap on the Welcome inkboard stays under budget', async ({ app, page }) => {
  await app.open()
  await app.ready()
  const cdp = await cdpFor(page)
  await page.waitForTimeout(2000)
  const used = await heapAfterGc(cdp)
  console.log(`idle heap ${(used / MB).toFixed(1)} MB`)
  expect(used).toBeLessThan(IDLE_HEAP_MB * MB)
})

test(`${SWITCHES} tab switches stay fast, keep the cache bounded and do not leak`, async ({ app, page }) => {
  await app.open()
  await app.ready()
  for (let i = 1; i < TAB_COUNT; i++) await page.keyboard.press('Meta+t')
  await expect(app.tabs()).toHaveCount(TAB_COUNT)
  const cdp = await cdpFor(page)

  const switchTo = async (i: number) => {
    const start = Date.now()
    await app.tabs().nth(i).click()
    await expect(
      page.locator(`[data-testid="canvas"][data-tab-id="${await app.tabs().nth(i).getAttribute('data-tab-id')}"]`),
    ).toBeVisible()
    await app.ready()
    return Date.now() - start
  }
  for (let i = 0; i < TAB_COUNT; i++) await switchTo(i) // warm-up pass
  const baseline = await heapAfterGc(cdp)

  const times: number[] = []
  for (let n = 0; n < SWITCHES; n++) times.push(await switchTo(n % TAB_COUNT))
  const after = await heapAfterGc(cdp)
  const cached = await page.evaluate(() => window.__inkboardCachedBoards?.() ?? -1)
  console.log(
    `tab switch median ${median(times)} ms, heap ${(baseline / MB).toFixed(1)} → ${(after / MB).toFixed(1)} MB, cache ${cached}`,
  )
  expect(median(times)).toBeLessThan(TAB_SWITCH_BUDGET_MS)
  expect(after - baseline).toBeLessThan(TAB_SWITCH_GROWTH_MB * MB)
  expect(cached).toBeLessThanOrEqual(STORE_CACHE_SIZE)
})

test('typing in a five-sheet chain stays within the input budget', async ({ app, page }) => {
  await app.open()
  await page.getByTestId('new-tab').click()
  await app.ready()
  await app.clickSheetLine(0)
  await app.pasteText(Array.from({ length: 56 * 4 + 20 }, (_, i) => `Line ${i + 1} of the chain`).join('\n'))
  await expect.poll(() => app.shapeCount('sheet')).toBe(5)
  await app.clickSheetLine(10)

  // Time from keydown to the end of its synchronous handling (ProseMirror, store write, re-flow).
  await page.evaluate(() => {
    const samples: number[] = []
    ;(window as unknown as { __keySamples: number[] }).__keySamples = samples
    window.addEventListener(
      'keydown',
      () => {
        const start = performance.now()
        queueMicrotask(() => setTimeout(() => samples.push(performance.now() - start), 0))
      },
      true,
    )
  })
  await page.keyboard.type('the quick brown fox jumps over the lazy dog '.repeat(3), { delay: 20 })
  const samples = await page.evaluate(() => (window as unknown as { __keySamples: number[] }).__keySamples)
  console.log(`keystroke handling median ${median(samples).toFixed(1)} ms over ${samples.length} keys`)
  expect(samples.length).toBeGreaterThan(100)
  expect(median(samples)).toBeLessThan(KEYSTROKE_BUDGET_MS)
})

test('a long editing session in a five-sheet chain does not leak', async ({ app, page }) => {
  test.setTimeout(EDIT_SESSION_MS + 90_000)
  await app.open()
  await app.ready()
  await page.getByTestId('new-tab').click()
  await app.ready()
  await app.clickSheetLine(0)
  await app.pasteText(Array.from({ length: 56 * 4 + 20 }, (_, i) => `Line ${i + 1} of the chain`).join('\n'))
  await expect.poll(() => app.shapeCount('sheet')).toBe(5)
  const cdp = await cdpFor(page)

  // One edit round: type, bold the last word, new line, and every fourth round undo it all.
  const editRound = async (n: number) => {
    await app.clickSheetLine(3 + (n % 20))
    await page.keyboard.type(`Round ${n} adds words `, { delay: 5 })
    await page.keyboard.press('Shift+Alt+ArrowLeft')
    await page.keyboard.press('Meta+b')
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    if (n % 4 === 3) {
      await page.keyboard.press('Meta+z')
      await page.keyboard.press('Meta+z')
    } else {
      await page.keyboard.press('Escape')
    }
  }
  let rounds = 0
  while (rounds < WARM_UP_ROUNDS) await editRound(rounds++)

  // Baseline on the other tab, after the warm-up, then back to the chain for the timed session.
  await app.tabs().nth(0).click()
  await app.ready()
  const baseHeap = await heapAfterGc(cdp)
  const baseDom = await domCounts(cdp)
  await app.tabs().nth(1).click()
  await app.ready()

  const start = Date.now()
  while (Date.now() - start < EDIT_SESSION_MS) await editRound(rounds++)
  expect(await app.shapeCount('sheet')).toBeGreaterThanOrEqual(5)

  await app.tabs().nth(0).click()
  await app.ready()
  const heap = await heapAfterGc(cdp)
  const dom = await domCounts(cdp)
  console.log(
    `editing ${rounds} rounds: heap ${(baseHeap / MB).toFixed(1)} → ${(heap / MB).toFixed(1)} MB, ` +
      `nodes ${baseDom.nodes} → ${dom.nodes}, listeners ${baseDom.listeners} → ${dom.listeners}`,
  )
  expect(heap - baseHeap).toBeLessThan(EDIT_GROWTH_MB * MB)
  expect(dom.nodes).toBeLessThanOrEqual(baseDom.nodes * DOM_SLACK)
  expect(dom.listeners).toBeLessThanOrEqual(baseDom.listeners * DOM_SLACK)
})
