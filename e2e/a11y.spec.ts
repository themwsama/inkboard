// Accessibility pass (Phase 6): axe finds no serious or critical problem in the main states, in light
// and dark chrome, and every toolbar control has a name VoiceOver can read.
import AxeBuilder from '@axe-core/playwright'
import { expect, test } from './app'

const SERIOUS = new Set(['serious', 'critical'])

async function audit(page: import('@playwright/test').Page, include?: string) {
  // Colors are checked at rest: a fade or swash in flight reads as low contrast.
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every((a) => a.playState !== 'running' || a.effect?.getComputedTiming().iterations === Infinity),
  )
  let builder = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa'])
  // tldraw draws the canvas itself; its internal layers are outside Inkboard's chrome.
  builder = builder.exclude('.tl-canvas').exclude('.tl-overlays')
  // The active tab's text sits on its marker swash, a z-index -1 sibling axe can't see as the
  // background; checked by eye in both themes (dark ink on the marker).
  builder = builder.exclude('.ib-tab.is-active').exclude('.ib-settings-tab.is-active')
  if (include) builder = builder.include(include)
  const result = await builder.analyze()
  return result.violations
    .filter((v) => SERIOUS.has(v.impact ?? ''))
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)
}

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(`${colorScheme} chrome`, () => {
    test.use({ colorScheme })

    test('the main window, Settings, import and search have no serious problems', async ({ app, page }) => {
      await app.open()
      await app.ready()
      await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
      expect(await audit(page)).toEqual([])
      await page.getByTestId('open-settings').click()
      expect(await audit(page, '[role="dialog"]')).toEqual([])
      await page.getByTestId('settings-agents').click()
      await expect(page.getByTestId('agent-claude').getByRole('status')).toHaveText('Connected')
      expect(await audit(page, '[role="dialog"]')).toEqual([])
      await page.keyboard.press('Escape')
      await page.getByTestId('import-video').click()
      expect(await audit(page, '[role="dialog"]')).toEqual([])
      await page.keyboard.press('Escape')
      await page.keyboard.press('Meta+Shift+f')
      expect(await audit(page, '[role="dialog"]')).toEqual([])
    })
  })
}

test('every toolbar and zoom control has a readable name', async ({ app, page }) => {
  await app.open()
  await app.ready()
  const controls = page.locator('.ib-canvas-toolbar button, .ib-zoom button')
  const count = await controls.count()
  expect(count).toBeGreaterThan(10)
  for (let i = 0; i < count; i++) {
    const name = await controls.nth(i).evaluate((el) => el.getAttribute('aria-label') ?? el.textContent ?? '')
    expect(name.trim(), await controls.nth(i).evaluate((el) => el.outerHTML.slice(0, 120))).not.toBe('')
  }
})

test('with reduced motion, tldraw animations are off', async ({ app, page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await app.open()
  await app.ready()
  expect(await app.editor((e) => e.user.getAnimationSpeed())).toBe(0)
})
