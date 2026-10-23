// The 9-state flag smoke (09 §4.4), run once per flag-state project. `export` and `fileImport` have
// entry points (the File menu items, the drop zone); the other flags gate later phases.
import { FEATURES } from '../src/ipc/types'
import { expect, test } from './app'

/** Effective features of a flag-state name, mirroring FLAG_STATES in src/features/flags.ts. */
function featuresOf(state: string): Record<(typeof FEATURES)[number], boolean> {
  const on = (f: string) => state !== 'all-off' && state !== `no-${f}`
  const raw = Object.fromEntries(FEATURES.map((f) => [f, on(f)])) as Record<(typeof FEATURES)[number], boolean>
  return {
    ...raw,
    mcpCanvasTools: raw.mcpCanvasTools && raw.chat,
    whisperFallback: raw.whisperFallback && raw.youtubeImport,
  }
}

test('@flags launches, switches every tab and logs no errors', async ({ app, page }) => {
  await app.open()
  await app.ready()
  await page.getByTestId('new-tab').click()
  await page.getByTestId('new-tab').click()
  await expect(app.tabs()).toHaveCount(3)
  for (let i = 0; i < 3; i++) {
    await app.tabs().nth(i).click()
    await expect(app.activeTab()).toHaveAttribute('data-tab-id', (await app.tabs().nth(i).getAttribute('data-tab-id'))!)
    await app.ready()
  }
  expect(app.errors).toEqual([])
  expect(await app.fake((f) => f.logs.filter((l) => l.level === 'error'))).toEqual([])
})

test('@flags Settings shows each feature as the state sets it', async ({ app, page, flagState }) => {
  await app.open()
  await app.ready()
  await page.getByTestId('open-settings').click()
  await page.getByTestId('settings-general').click()
  const features = featuresOf(flagState)
  for (const f of FEATURES) {
    await expect(page.getByTestId(`feature-${f}`)).toHaveAttribute('aria-checked', String(features[f]))
  }
})

test('@flags export runs only when its flag is on, and the core refuses it otherwise', async ({ app, flagState }) => {
  await app.open()
  await app.ready()
  const isOn = featuresOf(flagState).export
  await app.menu('export-png')
  if (isOn) {
    await expect.poll(() => app.fake((f) => f.exports.length)).toBe(1)
    return
  }
  await app.page.waitForTimeout(300)
  expect(await app.fake((f) => f.exports.length)).toBe(0)
  const refused = await app.fake((f) =>
    f.exportWrite('/tmp/x.png', new Uint8Array([1])).then(
      () => 'ok',
      (e: { code: string }) => e.code,
    ),
  )
  expect(refused).toBe('feature_disabled')
})

test('@flags dropped files are linked only when fileImport is on, and the core refuses it otherwise', async ({
  app,
  page,
  flagState,
}) => {
  await app.open()
  await app.ready()
  const isOn = featuresOf(flagState).fileImport
  const box = (await page.getByTestId('canvas').first().boundingBox())!
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  await app.fake((f, p) => f.dragFiles(['/Users/you/Documents/lecture-slides.pdf'], p.x, p.y, 'hover'), point)
  await expect(page.getByTestId('dropzone')).toHaveCount(isOn ? 1 : 0)
  await app.fake((f, p) => f.dragFiles(['/Users/you/Documents/lecture-slides.pdf'], p.x, p.y), point)
  if (isOn) {
    await expect.poll(() => app.shapeCount('document')).toBe(1)
    await expect(page.getByTestId('document')).toHaveAttribute('data-pages', '12')
    return
  }
  await page.waitForTimeout(300)
  expect(await app.shapeCount('document')).toBe(0)
  const refused = await app.fake((f) => {
    const ws = f.workspaceByName('Welcome')!.manifest.id
    return Promise.all([
      f.linkAdd(ws, { sourcePath: '/Users/you/Documents/lecture-slides.pdf' }),
      f.assetSave(ws, new Uint8Array([1]), 'a.png'),
    ]).then(
      () => 'ok',
      (e: { code: string }) => e.code,
    )
  })
  expect(refused).toBe('feature_disabled')
})
