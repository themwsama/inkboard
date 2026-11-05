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
  await expect(page.getByTestId('settings-agents')).toHaveCount(features.chat ? 1 : 0)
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

test('@flags chat exists only when its flag is on, and the core refuses agents otherwise', async ({
  app,
  page,
  flagState,
}) => {
  await app.open()
  await app.ready()
  const isOn = featuresOf(flagState).chat
  await expect(page.getByTestId('chat-panel')).toHaveCount(isOn ? 1 : 0)
  await page.keyboard.press('Meta+j')
  await expect(page.getByRole('button', { name: 'Open chat (⌘J)' })).toHaveCount(isOn ? 1 : 0)
  await page.getByTestId('open-settings').click()
  await page.getByTestId('settings-general').click()
  const settings = page.getByRole('dialog')
  await expect(settings.getByRole('radiogroup', { name: 'Agent' })).toHaveCount(isOn ? 1 : 0)
  await expect(settings.getByText('Allow agents to run shell commands')).toHaveCount(isOn ? 1 : 0)
  if (isOn) return
  const refused = await app.fake((f) => {
    const ws = f.workspaceByName('Welcome')!.manifest.id
    return f.agentSend(ws, 'claude', 'hi', { tabId: null, selection: [] }).then(
      () => 'ok',
      (e: { code: string }) => e.code,
    )
  })
  expect(refused).toBe('feature_disabled')
  expect(await app.fake((f) => [f.agents.running, f.agents.sent.length])).toEqual([0, 0])
})

test('@flags video import exists only when its flag is on, and the core refuses it otherwise', async ({
  app,
  page,
  flagState,
}) => {
  await app.open()
  await app.ready()
  const features = featuresOf(flagState)
  await expect(page.getByTestId('import-video')).toHaveCount(features.youtubeImport ? 1 : 0)
  await page.keyboard.press('Meta+Shift+i')
  await expect(page.getByTestId('import-dialog')).toHaveCount(features.youtubeImport ? 1 : 0)
  if (features.youtubeImport) {
    const notes = page.getByTestId('import-dialog').getByRole('checkbox', { name: 'Write notes onto lined sheets' })
    await expect(notes).toHaveCount(features.chat && features.mcpCanvasTools ? 1 : 0)
    return
  }
  await app.menu('import-video')
  await page.waitForTimeout(200)
  await expect(page.getByTestId('import-dialog')).toHaveCount(0)
  const refused = await app.fake((f) => {
    const ws = f.workspaceByName('Welcome')!.manifest.id
    return f.videoImport(ws, { url: 'https://youtu.be/capCapCap01', writeNotes: false, keepContext: true }).then(
      () => 'ok',
      (e: { code: string }) => e.code,
    )
  })
  expect(refused).toBe('feature_disabled')
})

test('@flags find exists only when search is on, and the core refuses search otherwise', async ({
  app,
  page,
  flagState,
}) => {
  await app.open()
  await app.ready()
  const isOn = featuresOf(flagState).search
  await page.keyboard.press('Meta+f')
  await expect(page.getByTestId('find-bar')).toHaveCount(isOn ? 1 : 0)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Meta+Shift+f')
  await expect(page.getByTestId('search-panel')).toHaveCount(isOn ? 1 : 0)
  if (isOn) return
  await app.menu('find-in-inkboard')
  await page.waitForTimeout(200)
  await expect(page.getByTestId('search-panel')).toHaveCount(0)
  const refused = await app.fake((f) =>
    f.search(null, 'welcome').then(
      () => 'ok',
      (e: { code: string }) => e.code,
    ),
  )
  expect(refused).toBe('feature_disabled')
})

test('@flags cleaning up unused files needs fileImport, in the button and in the core', async ({
  app,
  page,
  flagState,
}) => {
  await app.open()
  await app.ready()
  const isOn = featuresOf(flagState).fileImport
  await page.getByTestId('open-settings').click()
  await page.getByTestId('settings-board').click()
  await expect(page.getByTestId('cleanup-unused')).toBeEnabled({ enabled: isOn })
  const code = await app.fake((f) => {
    const ws = f.workspaceByName('Welcome')!.manifest.id
    return f.assetsCleanupScan(ws).then(
      () => 'ok',
      (e: { code: string }) => e.code,
    )
  })
  expect(code).toBe(isOn ? 'ok' : 'feature_disabled')
})
