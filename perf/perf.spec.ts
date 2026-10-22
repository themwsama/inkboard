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
