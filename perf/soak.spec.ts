// Soak tier (09 §5.1, §5.4): the mixed scenario for SOAK_MINUTES (60 by default), sampling the JS heap
// every 30 s after GC. Over the last half, the heap may grow at most 1 MB per 10 min, and its peak may
// sit at most 60 MB above the baseline. Run with `pnpm test:soak`; the fast tier skips it. The real
// app's WebContent and core footprint are measured on the Mac (docs/RELEASE-CHECK-LOCAL.md).
import type { CDPSession } from '@playwright/test'
import { expect, test } from '../e2e/app'

const MB = 1024 * 1024
const MINUTES = Number(process.env.SOAK_MINUTES ?? 60)
const SAMPLE_MS = 30_000
const SLOPE_MB_PER_10_MIN = 1
const PEAK_OVER_BASELINE_MB = 60
/** One round per 2 s, about a person's pace; each round leaves the documents as it found them. */
const ROUND_MS = 2000

async function heap(cdp: CDPSession) {
  await cdp.send('HeapProfiler.collectGarbage')
  return (await cdp.send('Runtime.getHeapUsage')).usedSize
}

/** Least-squares slope of (minutes, bytes) samples, in bytes per minute. */
export function slope(samples: { at: number; bytes: number }[]): number {
  const n = samples.length
  const mx = samples.reduce((s, p) => s + p.at, 0) / n
  const my = samples.reduce((s, p) => s + p.bytes, 0) / n
  const num = samples.reduce((s, p) => s + (p.at - mx) * (p.bytes - my), 0)
  const den = samples.reduce((s, p) => s + (p.at - mx) ** 2, 0)
  return den ? num / den : 0
}

test.skip(!process.env.SOAK, 'soak tier only: pnpm test:soak')

test(`the mixed scenario stays flat for ${MINUTES} min`, async ({ app, page }) => {
  test.setTimeout((MINUTES + 5) * 60_000)
  await app.open()
  await app.ready()
  for (let i = 0; i < 4; i++) await page.keyboard.press('Meta+t')
  await app.ready()
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('HeapProfiler.enable')

  // One round of the mixed scenario: switch tabs, type on a sheet and undo it, draw and delete
  // shapes, and find. Content and undo history end where they started, so growth is a leak.
  const round = async (n: number) => {
    const started = Date.now()
    await app
      .tabs()
      .nth(n % 5)
      .click()
    await app.ready()
    await app.clickSheetLine(2 + (n % 10))
    await page.keyboard.type(`soak round ${n} `, { delay: 3 })
    await page.keyboard.press('Escape')
    await page.keyboard.press('Meta+z')
    await app.editor((e, i) => {
      e.run(
        () => {
          const ids = Array.from({ length: 20 }, (_, k) => {
            const id = `shape:soak${i}_${k}` as never
            e.createShape({ id, type: 'geo', x: 1200 + k * 40, y: (i % 10) * 40 })
            return id
          })
          e.deleteShapes(ids)
        },
        { history: 'ignore' },
      )
    }, n)
    await page.keyboard.press('Meta+f')
    await page.getByTestId('find-bar').getByRole('textbox').fill('soak round')
    await page.keyboard.press('Escape')
    await page.waitForTimeout(Math.max(0, ROUND_MS - (Date.now() - started)))
  }

  let n = 0
  for (let i = 0; i < 10; i++) await round(n++) // warm-up
  const baseline = await heap(cdp)
  const samples: { at: number; bytes: number }[] = []
  const start = Date.now()
  let nextSample = start
  while (Date.now() - start < MINUTES * 60_000) {
    await round(n++)
    if (Date.now() >= nextSample) {
      samples.push({ at: (Date.now() - start) / 60_000, bytes: await heap(cdp) })
      nextSample += SAMPLE_MS
    }
  }
  const late = samples.filter((s) => s.at >= MINUTES / 2)
  const perTen = (slope(late.length >= 2 ? late : samples) * 10) / MB
  const peak = Math.max(...samples.map((s) => s.bytes))
  console.log(
    `soak ${MINUTES} min, ${n} rounds: baseline ${(baseline / MB).toFixed(1)} MB, peak ${(peak / MB).toFixed(1)} MB, ` +
      `late slope ${perTen.toFixed(2)} MB / 10 min`,
  )
  expect(perTen).toBeLessThanOrEqual(SLOPE_MB_PER_10_MIN)
  expect(peak - baseline).toBeLessThanOrEqual(PEAK_OVER_BASELINE_MB * MB)
})
