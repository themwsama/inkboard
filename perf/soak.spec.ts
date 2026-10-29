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
  test.setTimeout((MINUTES + 6) * 60_000)
  await app.open()
  await app.ready()
  for (let i = 0; i < 4; i++) await page.keyboard.press('Meta+t')
  await app.ready()
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('HeapProfiler.enable')

  // The scenario runs inside the page, driven by one evaluate for the whole run: a Playwright call per
  // round compiles a new script each time, which DevTools keeps, and would read as a leak. Each round
  // switches tab, types on a sheet and undoes it, draws and deletes shapes, and finds; content and
  // undo history end where they started, so growth is the app's.
  const driver = page.evaluate(
    async ({ minutes, roundMs }) => {
      type Ed = {
        getCurrentPageShapes(): { id: string; type: string }[]
        setEditingShape(id: string | null): void
        getRichTextEditor(): { commands: { insertContent(t: string): void; focus(): void } } | null
        undo(): void
        run(fn: () => void, o: object): void
        createShape(s: object): void
        deleteShapes(ids: string[]): void
        select(id: string): void
      }
      const w = window as unknown as { __inkboardEditor?: Ed }
      const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
      const key = (k: string, meta = false) =>
        window.dispatchEvent(new KeyboardEvent('keydown', { key: k, metaKey: meta, bubbles: true }))
      const end = Date.now() + minutes * 60_000
      let n = 0
      for (; Date.now() < end; n++) {
        const started = Date.now()
        const tabs = document.querySelectorAll<HTMLElement>('[data-testid="tab"]')
        tabs[n % tabs.length]?.click()
        await wait(150)
        const editor = w.__inkboardEditor
        const sheet = editor?.getCurrentPageShapes().find((s) => s.type === 'sheet')
        if (editor && sheet) {
          editor.select(sheet.id)
          editor.setEditingShape(sheet.id)
          await wait(50)
          for (const word of `soak round ${n}`.split(' ')) {
            editor.getRichTextEditor()?.commands.insertContent(`${word} `)
            await wait(10)
          }
          editor.setEditingShape(null)
          editor.undo()
          editor.run(
            () => {
              // The same ids each round: tldraw hashes ids into a cache that only resets at 24,000
              // entries, so 20 new ids a round would read as growth for most of an hour.
              const ids = Array.from({ length: 20 }, (_, k) => `shape:soak${k}`)
              ids.forEach((id, k) => editor.createShape({ id, type: 'geo', x: 1200 + k * 40, y: (n % 10) * 40 }))
              editor.deleteShapes(ids)
            },
            { history: 'ignore' },
          )
        }
        key('f', true)
        await wait(50)
        const input = document.querySelector<HTMLInputElement>('[data-testid="find-bar"] input')
        if (input) {
          const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
          set.call(input, 'soak round')
          input.dispatchEvent(new Event('input', { bubbles: true }))
          await wait(50)
          input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        }
        await wait(Math.max(0, roundMs - (Date.now() - started)))
      }
      return n
    },
    { minutes: MINUTES + 1, roundMs: ROUND_MS },
  )

  await page.waitForTimeout(60_000) // warm-up minute, inside the driver's run
  const baseline = await heap(cdp)
  const samples: { at: number; bytes: number }[] = []
  const start = Date.now()
  while (Date.now() - start < MINUTES * 60_000) {
    await page.waitForTimeout(SAMPLE_MS)
    samples.push({ at: (Date.now() - start) / 60_000, bytes: await heap(cdp) })
  }
  const n = await driver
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
