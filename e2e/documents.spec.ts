// PDF and Word documents shown as their pages, and Word files as sheets (07 §6, §7; 09 §3).
import { unzipSync, strFromU8 } from 'fflate'
import { expect, test, type App } from './app'

const PDF = '/Users/you/Documents/lecture-slides.pdf'
const DOCX = '/Users/you/Documents/essay-draft.docx'

async function drop(app: App, paths: string[]) {
  const box = (await app.page.getByTestId('canvas').first().boundingBox())!
  const p = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  await app.fake((f, a) => f.dragFiles(a.paths, a.x, a.y), { paths, ...p })
}

/** Drops a document and waits for its first page to be drawn. */
async function dropDocument(app: App, path: string, pages: number) {
  await drop(app, [path])
  const doc = app.page.getByTestId('document')
  await expect(doc).toHaveAttribute('data-pages', String(pages), { timeout: 15_000 })
  await expect(doc.locator('canvas[data-drawn="true"]').first()).toBeVisible({ timeout: 15_000 })
  return doc
}

function documentProps(app: App) {
  return app.editor(
    (e) =>
      (
        e.getCurrentPageShapes().find((s) => s.type === 'document') as unknown as {
          props: { mode: string; page: number; w: number; h: number }
        }
      ).props,
  )
}

/** Screen point of the middle of the pages, above the page bar. */
function pagesMiddle(app: App) {
  return app.editor((e) => {
    const shape = e.getCurrentPageShapes().find((s) => s.type === 'document')!
    const b = e.getShapePageBounds(shape.id)!
    return e.pageToScreen({ x: b.midX, y: b.minY + (b.h - 40) / 2 })
  })
}

async function menuOn(app: App, point: { x: number; y: number }, testId: string) {
  await app.page.mouse.click(point.x, point.y, { button: 'right' })
  await app.page.getByTestId(testId).click()
}

test.beforeEach(async ({ app }) => {
  await app.open()
  await app.ready()
  // An empty board: the Welcome sheets would count as sheets made from a Word file.
  await app.editor((e) => {
    e.deleteShapes([...e.getCurrentPageShapeIds()])
    e.setCamera({ x: 0, y: 0, z: 0.75 })
  })
})

test.describe('Pages', () => {
  test('a PDF shows its first page, takes its shape, and is linked, not copied', async ({ app, page }) => {
    const doc = await dropDocument(app, PDF, 12)
    await expect(doc).toHaveAttribute('data-mode', 'paged')
    await expect(page.getByTestId('doc-page-input')).toHaveValue('1')
    await expect(doc).toContainText('of 12')
    // Landscape slides: 320 wide, the page's ratio plus the page bar.
    expect(await documentProps(app)).toMatchObject({ w: 320, h: 291 })
    const ws = await app.fake((f) => f.workspaceByName('Welcome')!.manifest.id)
    const paths = await app.fake((f, w) => Object.values(f.links.linksOf(w)).map((l) => l.path), ws)
    expect(paths).toEqual([PDF])
  })

  test('paged: the arrows step a page and the number box jumps; page turns are not undo steps', async ({
    app,
    page,
  }) => {
    const doc = await dropDocument(app, PDF, 12)
    await expect(page.getByTestId('doc-prev')).toBeDisabled()
    await page.getByTestId('doc-next').click()
    await expect(doc).toHaveAttribute('data-page', '2')
    await expect(doc.locator('canvas[data-page="2"][data-drawn="true"]')).toBeVisible()

    const input = page.getByTestId('doc-page-input')
    await input.fill('12')
    await input.press('Enter')
    await expect(doc).toHaveAttribute('data-page', '12')
    await expect(page.getByTestId('doc-next')).toBeDisabled()
    // A number past the end goes to the last page; Esc leaves the page as it was.
    await input.fill('7')
    await input.press('Escape')
    await expect(doc).toHaveAttribute('data-page', '12')
    await input.fill('99')
    await input.press('Enter')
    await expect(input).toHaveValue('12')
    await page.getByTestId('doc-prev').click()
    expect((await documentProps(app)).page).toBe(11)

    await page.keyboard.press('Meta+z')
    await expect.poll(() => app.shapeCount('document')).toBe(0)
  })

  test('scroll: pages stack inside the item and scroll with the wheel once it is selected', async ({ app, page }) => {
    const doc = await dropDocument(app, PDF, 12)
    await page.getByTestId('doc-mode-scroll').click()
    await expect(doc).toHaveAttribute('data-mode', 'scroll')
    const scroller = page.getByTestId('doc-scroll')
    await expect(scroller.locator('canvas[data-page="1"][data-drawn="true"]')).toBeVisible()

    const middle = await pagesMiddle(app)
    const camera = await app.editor((e) => e.getCamera())
    await page.mouse.click(middle.x, middle.y)
    await page.mouse.wheel(0, 600)
    await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
    await expect.poll(async () => Number(await doc.getAttribute('data-page'))).toBeGreaterThan(1)
    expect(await app.editor((e) => e.getCamera())).toEqual(camera)

    // The number box scrolls to the page; it is saved once scrolling stops.
    const input = page.getByTestId('doc-page-input')
    await input.fill('9')
    await input.press('Enter')
    await expect(doc).toHaveAttribute('data-page', '9')
    await expect(scroller.locator('canvas[data-page="9"][data-drawn="true"]')).toBeVisible()
    await expect.poll(async () => (await documentProps(app)).page).toBe(9)

    // Back to one page at a time, on the same page. The mode change is an undo step.
    await page.getByTestId('doc-mode-paged').click()
    await expect(doc).toHaveAttribute('data-mode', 'paged')
    await expect(doc).toHaveAttribute('data-page', '9')
    await page.keyboard.press('Meta+z')
    await expect(doc).toHaveAttribute('data-mode', 'scroll')
  })

  test('scroll: while the item is not selected the wheel pans the board', async ({ app, page }) => {
    const doc = await dropDocument(app, PDF, 12)
    await page.getByTestId('doc-mode-scroll').click()
    await expect(doc).toHaveAttribute('data-mode', 'scroll')
    await app.editor((e) => void e.selectNone())
    const middle = await pagesMiddle(app)
    const camera = await app.editor((e) => e.getCamera())
    await page.mouse.move(middle.x, middle.y)
    await page.mouse.wheel(0, 300)
    await expect.poll(async () => (await app.editor((e) => e.getCamera())).y).not.toBe(camera.y)
    expect(await page.getByTestId('doc-scroll').evaluate((el) => el.scrollTop)).toBe(0)
  })

  test('a resized document draws its page at the new size', async ({ app, page }) => {
    const doc = await dropDocument(app, PDF, 12)
    await app.editor((e) => {
      const shape = e.getCurrentPageShapes().find((s) => s.type === 'document')!
      e.resizeShape(shape.id, { x: 2, y: 2 })
    })
    await expect.poll(async () => (await documentProps(app)).w).toBe(640)
    await expect(doc.locator('canvas[data-drawn="true"]')).toBeVisible()
    // Wide enough for the name in the bar.
    await expect(page.locator('.ib-doc-name')).toHaveText('lecture-slides.pdf')
  })

  test('a deleted document shows the placeholder; Locate… brings its pages back', async ({ app, page }) => {
    await dropDocument(app, PDF, 12)
    await app.fake((f, path) => f.links.deleteFile(path), PDF)
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(page.getByTestId('missing-file')).toContainText('lecture-slides.pdf')
    await expect(page.getByTestId('document')).toHaveCount(0)
    await app.fake((f, path) => void (f.nextFile = path), '/Users/you/Documents/lecture-slides-v2.pdf')
    await app.fake((f) => f.links.addFile('/Users/you/Documents/lecture-slides-v2.pdf', { kind: 'pdf', size: 9000 }))
    await page.getByTestId('missing-locate').click()
    await expect(page.getByTestId('document')).toHaveAttribute('data-pages', /\d+/)
  })

  test('Show pages turns an older PDF file card into its pages', async ({ app, page }) => {
    await drop(app, [PDF])
    await expect.poll(() => app.shapeCount('document')).toBe(1)
    // A Phase 2 board has file cards for documents: rebuild one from the placed document.
    await app.editor((e) => {
      const doc = e.getCurrentPageShapes().find((s) => s.type === 'document') as unknown as {
        id: string
        props: { name: string; ref: unknown; size: number }
      }
      e.deleteShapes([doc.id as never])
      e.createShape({
        type: 'filecard',
        x: 0,
        y: 0,
        props: { kind: 'pdf', name: doc.props.name, ref: doc.props.ref, size: doc.props.size },
      } as never)
    })
    const p = await app.editor((e) =>
      e.pageToScreen(e.getShapePageBounds(e.getCurrentPageShapes().find((s) => s.type === 'filecard')!.id)!.center),
    )
    await menuOn(app, p, 'ctx-show-pages')
    await expect(page.getByTestId('document')).toHaveAttribute('data-pages', '12')
    expect(await app.shapeCount('filecard')).toBe(0)
  })
})

test.describe('Word documents and sheets', () => {
  test('a Word file shows its pages; Edit as sheets makes lined sheets and leaves it unchanged', async ({
    app,
    page,
  }) => {
    const doc = await dropDocument(app, DOCX, 3)
    await expect(doc).toContainText('DOCX')
    const ws = await app.fake((f) => f.workspaceByName('Welcome')!.manifest.id)
    const before = await app.fake((f, w) => f.links.linksOf(w), ws)

    await menuOn(app, await pagesMiddle(app), 'ctx-edit-sheets')
    await expect(
      page.locator('.ib-toast', { hasText: 'Made sheets from essay-draft.docx · the original is unchanged' }),
    ).toBeVisible()
    await expect.poll(() => app.shapeCount('sheet')).toBeGreaterThanOrEqual(1)
    const first = await app.sheetWriting(0)
    await expect(first.locator('h1')).toHaveText('Essay draft')
    await expect(first.locator('strong').first()).toBeVisible()
    await expect(first.locator('ul[data-type="taskList"]')).toHaveCount(1)
    await expect(page.locator('.ib-sheet-caption')).toHaveText('From essay-draft.docx')
    expect(await app.fake((f, w) => f.links.linksOf(w), ws)).toEqual(before)

    // One undo step takes the sheets away again and keeps the document.
    await page.keyboard.press('Meta+z')
    await expect.poll(() => app.shapeCount('sheet')).toBe(0)
    expect(await app.shapeCount('document')).toBe(1)
  })

  test('a Word file longer than a sheet chains on to more sheets', async ({ app }) => {
    await dropDocument(app, DOCX, 3)
    await menuOn(app, await pagesMiddle(app), 'ctx-edit-sheets')
    await expect.poll(() => app.shapeCount('sheet')).toBeGreaterThanOrEqual(2)
    const chains = await app.editor(
      (e) =>
        new Set(
          e
            .getCurrentPageShapes()
            .filter((s) => s.type === 'sheet')
            .map((s) => (s.props as { chainId: string }).chainId),
        ).size,
    )
    expect(chains).toBe(1)
  })

  test('Export as Word writes the sheets as a .docx with their formatting', async ({ app, page }) => {
    await dropDocument(app, DOCX, 3)
    await menuOn(app, await pagesMiddle(app), 'ctx-edit-sheets')
    await expect.poll(() => app.shapeCount('sheet')).toBeGreaterThanOrEqual(1)
    // Near the sheet's top left: its middle is off screen.
    const sheet = await app.editor((e) => {
      const s = e.getCurrentPageShapes().find((x) => x.type === 'sheet')!
      const b = e.getShapePageBounds(s.id)!
      return e.pageToScreen({ x: b.minX + 40, y: b.minY + 40 })
    })
    await menuOn(app, sheet, 'ctx-export-word')
    await expect(page.locator('.ib-toast', { hasText: 'Exported essay-draft.docx' })).toBeVisible()
    const written = await app.fake((f) => ({
      path: f.exports.at(-1)!.path,
      bytes: Array.from(f.lastExport ?? []),
    }))
    expect(written.path).toBe('/Users/you/Desktop/essay-draft.docx')
    const files = unzipSync(new Uint8Array(written.bytes))
    const xml = strFromU8(files['word/document.xml'])
    expect(xml).toContain('Essay draft')
    expect(xml).toContain('<w:pStyle w:val="Heading1"/>')
    expect(xml).toContain('<w:b/><w:bCs/>')
    expect(xml).toContain('w:hyperlink')
  })

  test('Edit as sheets is not offered for a PDF; Export as Word is not offered off a sheet', async ({ app, page }) => {
    await dropDocument(app, PDF, 12)
    const p = await pagesMiddle(app)
    await page.mouse.click(p.x, p.y, { button: 'right' })
    await expect(page.getByTestId('ctx-open')).toBeVisible()
    await expect(page.getByTestId('ctx-edit-sheets')).toHaveCount(0)
    await expect(page.getByTestId('ctx-export-word')).toHaveCount(0)
  })
})
