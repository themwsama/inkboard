import { expect, test, type Page } from '@playwright/test'

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
// 4x4 red PNG
const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEklEQVR4nGP4z8CAB+GTG8HSALfKY52fTcuYAAAAAElFTkSuQmCC'

async function seedTabA(page: Page) {
  await page.evaluate((png) => {
    const ed = (window as any).editor
    const { createShapeId, AssetRecordType } = (window as any).tl
    const a = createShapeId('boxA')
    const b = createShapeId('boxB')
    const arrow = createShapeId('arrow')
    const img = createShapeId('img')
    const assetId = AssetRecordType.createId('png1')
    ed.createAssets([{ id: AssetRecordType.createId('lnk1'), typeName: 'asset', type: 'image', props: { name: 'linked.png', src: 'asset://link/lnk_test1', w: 4, h: 4, mimeType: 'image/png', isAnimated: false }, meta: { linkId: 'lnk_test1' } }])
    ed.createAssets([{ id: assetId, typeName: 'asset', type: 'image', props: { name: 'red.png', src: png, w: 4, h: 4, mimeType: 'image/png', isAnimated: false }, meta: {} }])
    ed.createShapes([
      { id: a, type: 'geo', x: 100, y: 100, props: { w: 120, h: 80 } },
      { id: b, type: 'geo', x: 400, y: 100, props: { w: 120, h: 80 } },
      { id: arrow, type: 'arrow', x: 0, y: 0, props: { start: { x: 220, y: 140 }, end: { x: 400, y: 140 } } },
      { id: img, type: 'image', x: 100, y: 300, props: { assetId, w: 64, h: 64 } },
      { id: createShapeId('img2'), type: 'image', x: 300, y: 300, props: { assetId: AssetRecordType.createId('lnk1'), w: 64, h: 64 } },
    ])
    const common = { normalizedAnchor: { x: 0.5, y: 0.5 }, isExact: false, isPrecise: false, snap: 'none' }
    ed.createBindings([
      { type: 'arrow', fromId: arrow, toId: a, props: { terminal: 'start', ...common } },
      { type: 'arrow', fromId: arrow, toId: b, props: { terminal: 'end', ...common } },
    ])
    ed.selectAll()
  }, PNG)
}

function summary(page: Page) {
  return page.evaluate(() => {
    const ed = (window as any).editor
    const shapes = ed.getCurrentPageShapes()
    const arrow = shapes.find((s: any) => s.type === 'arrow')
    const bindings = arrow ? ed.getBindingsFromShape(arrow, 'arrow') : []
    const image = shapes.find((s: any) => s.type === 'image' && ed.getAsset(s.props.assetId)?.props.src?.startsWith('data:'))
    const asset = image ? ed.getAsset(image.props.assetId) : undefined
    const linkSrcs = ed.getAssets().map((a: any) => a.props.src).filter((s: string) => !s?.startsWith('data:'))
    return {
      types: shapes.map((s: any) => s.type).sort(),
      bindings: bindings.map((b: any) => `${b.props.terminal}->${ed.getShape(b.toId)?.type}`).sort(),
      boundToPasted: bindings.every((b: any) => shapes.some((s: any) => s.id === b.toId)),
      assetSrcPrefix: asset?.props.src?.slice(0, 22),
      assetCount: ed.getAssets().length,
      linkSrcs,
      assetIds: ed.getAssets().map((a: any) => a.id),
      lnk1: (() => { const a = ed.getAsset('asset:lnk1'); return a && { src: a.props.src.slice(0, 30), meta: a.meta } })(),
    }
  })
}

test('copy in tab A, paste into tab B (separate store): shapes, bindings, image survive', async ({ page, browserName, context }) => {
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/?spike=s4')
  await page.locator('.tl-canvas').waitFor()
  await seedTabA(page)
  const before = await summary(page)
  console.log('tab A', JSON.stringify(before))

  // Real shortcut first; tldraw handles the native "copy" event and writes navigator.clipboard.
  await page.locator('.tl-canvas').click({ position: { x: 700, y: 500 } })
  await page.evaluate(() => { (window as any).editor.selectAll() })
  await page.keyboard.press(`${MOD}+c`)
  await page.waitForTimeout(300)
  let html = await page.evaluate(async () => {
    try {
      const items = await navigator.clipboard.read()
      for (const it of items) if (it.types.includes('text/html')) return await (await it.getType('text/html')).text()
      return await navigator.clipboard.readText()
    } catch (e) {
      return `ERR ${(e as Error).message}`
    }
  })
  let via = 'keyboard'
  if (!html.includes('data-tldraw')) {
    // Fallback: synthetic copy event drives the same tldraw handler.
    via = `synthetic (keyboard gave: ${html.slice(0, 60)})`
    html = await page.evaluate(async () => {
      let captured = ''
      const orig = navigator.clipboard.write.bind(navigator.clipboard)
      ;(navigator.clipboard as any).write = async (items: ClipboardItem[]) => {
        for (const it of items) if (it.types.includes('text/html')) captured = await (await it.getType('text/html')).text()
        return orig(items).catch(() => undefined)
      }
      document.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true }))
      for (let i = 0; i < 50 && !captured; i++) await new Promise((r) => setTimeout(r, 20))
      return captured
    })
  }
  console.log('copy via', via, 'payload bytes', html.length)
  expect(html).toContain('data-tldraw')

  await page.getByTestId('tab-b').click()
  await expect(page.getByTestId('current-tab')).toHaveText('b')
  await page.locator('.tl-canvas').waitFor()
  await page.waitForTimeout(200)
  expect((await summary(page)).types).toEqual([])
  await page.locator('.tl-canvas').click({ position: { x: 700, y: 500 } })
  // Paste: real paste event with a DataTransfer carrying what the clipboard holds.
  await page.evaluate((payload) => {
    const dt = new DataTransfer()
    dt.setData('text/html', payload)
    document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  }, html)
  await page.waitForTimeout(500)
  const after = await summary(page)
  console.log('tab B', JSON.stringify(after))
  expect(after.types).toEqual(before.types)
  expect(after.bindings).toEqual(['end->geo', 'start->geo'])
  expect(after.boundToPasted).toBe(true)
  expect(after.assetSrcPrefix).toBe('data:image/png;base64,')
  // Tab A's store is untouched.
  const aShapes = await page.evaluate(() => (window as any).stores.a.allRecords().filter((r: any) => r.typeName === 'shape').length)
  expect(aShapes).toBe(5)
  console.log('linked asset after paste', JSON.stringify(after.lnk1))
  expect(after.lnk1).toEqual({ src: 'asset://link/lnk_test1', meta: { linkId: 'lnk_test1' } })
})
