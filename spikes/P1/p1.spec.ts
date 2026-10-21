import { expect, test, type CDPSession, type Page } from '@playwright/test'
import { sheetRect } from './helpers'

// P1: are CDP heap and DOM counters stable enough (±5 %) to enforce 09 §5 budgets?
const ROUNDS = 5
const LONG = 'Entropy is a measure of how many microscopic arrangements match the same macroscopic state. '.repeat(10)

async function sample(cdp: CDPSession) {
  await cdp.send('HeapProfiler.collectGarbage')
  const heap = await cdp.send('Runtime.getHeapUsage')
  const dom = await cdp.send('Memory.getDOMCounters')
  return { heapMB: heap.usedSize / 2 ** 20, nodes: dom.nodes, listeners: dom.jsEventListeners }
}

async function min3(cdp: CDPSession) {
  const s = [await sample(cdp), await sample(cdp), await sample(cdp)]
  return { heapMB: Math.min(...s.map((x) => x.heapMB)), nodes: Math.min(...s.map((x) => x.nodes)), listeners: Math.min(...s.map((x) => x.listeners)), spreadMB: Math.max(...s.map((x) => x.heapMB)) - Math.min(...s.map((x) => x.heapMB)) }
}

/** Fill the chain to 3 sheets, then undo everything back to an empty sheet. */
async function burst(page: Page) {
  for (let i = 0; (await page.locator('.paper').count()) < 3 && i < 40; i++) {
    await page.keyboard.insertText(`P${i} ${LONG}`)
    await page.keyboard.press('Enter')
  }
  const peak = await page.locator('.paper').count()
  for (let i = 0; i < 200 && (await page.locator('.paper').count()) > 1; i++) await page.keyboard.press('ControlOrMeta+z')
  return peak
}

const spread = (a: number[]) => (Math.max(...a) - Math.min(...a)) / (a.reduce((x, y) => x + y) / a.length)

test('CDP heap and DOM counters are stable across fresh pages and after a burst', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'CDP is Chromium-only')
  test.setTimeout(600_000)
  const rows = []
  for (let r = 0; r < ROUNDS; r++) {
    await page.goto('/?spike=s2')
    await page.locator('.paper .tiptap').first().waitFor()
    const cdp = await context.newCDPSession(page)
    const s = (await sheetRect(page))!
    await page.mouse.click(s.x + 300, s.y + 120)
    await burst(page) // warm-up pass
    await page.waitForTimeout(500)
    const base = await min3(cdp)
    const peak = await burst(page)
    await page.waitForTimeout(500)
    const after = await min3(cdp)
    rows.push({ round: r, peakSheets: peak, base, after, growthMB: after.heapMB - base.heapMB })
    await cdp.detach()
  }
  for (const row of rows) console.log('P1', JSON.stringify(row, (_k, v) => (typeof v === 'number' ? +v.toFixed(2) : v)))
  const baseHeap = rows.map((x) => x.base.heapMB)
  const summary = {
    baseHeapSpread: spread(baseHeap),
    baseNodesSpread: spread(rows.map((x) => x.base.nodes)),
    maxSampleSpreadMB: Math.max(...rows.flatMap((x) => [x.base.spreadMB, x.after.spreadMB])),
    maxGrowthMB: Math.max(...rows.map((x) => x.growthMB)),
    nodesReturn: rows.map((x) => x.after.nodes - x.base.nodes),
    listenersReturn: rows.map((x) => x.after.listeners - x.base.listeners),
  }
  console.log('P1 summary', JSON.stringify(summary))
  expect(summary.baseHeapSpread).toBeLessThan(0.05)
})
