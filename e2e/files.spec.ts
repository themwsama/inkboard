// Linked and generated files (09 §3: Drop, Missing files, Clipboard between inkboards).
import { clipboardAccess, expect, test, type App } from './app'

const PNG = '/Users/you/Pictures/carnot.png'
const PDF = '/Users/you/Documents/lecture-slides.pdf'
const OTHER_PNG = '/Users/you/Pictures/diagram.png'
const DOCX = '/Users/you/Documents/essay-draft.docx'
const KEYNOTE = '/Users/you/Documents/notes.key'
const SCRIPT = '/Users/you/Downloads/payload.command'
const REVEALED = 'Shown in Finder · not a file Inkboard opens'

/** Window point of the middle of the canvas. */
async function canvasMiddle(app: App) {
  const box = (await app.page.getByTestId('canvas').first().boundingBox())!
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

async function drop(app: App, paths: string[]) {
  const p = await canvasMiddle(app)
  await app.fake((f, a) => f.dragFiles(a.paths, a.x, a.y), { paths, ...p })
}

/** The window regains focus, which re-resolves every linked file (02 §7.5). */
function refocus(app: App) {
  return app.page.evaluate(() => window.dispatchEvent(new Event('focus')))
}

function welcomeId(app: App) {
  return app.fake((f) => f.workspaceByName('Welcome')!.manifest.id)
}

test.use(clipboardAccess)

test.beforeEach(async ({ app }) => {
  await app.open()
  await app.ready()
  await app.editor((e) => void e.setCamera({ x: 0, y: 0, z: 0.5 }))
})

test.describe('Drop', () => {
  test('dropped files are linked in place: an image and a document, cascading, one undo step', async ({
    app,
    page,
  }) => {
    const p = await canvasMiddle(app)
    await app.fake((f, a) => f.dragFiles([], a.x, a.y, 'hover'), p)
    await expect(page.getByTestId('dropzone')).toHaveClass(/is-active/)
    await expect(page.getByTestId('dropzone')).toContainText('Drop images, PDFs or Word docs onto the board')

    await drop(app, [PNG, PDF])
    await expect(page.getByTestId('dropzone')).not.toHaveClass(/is-active/)
    await expect.poll(() => app.shapeCount('image')).toBe(1)
    await expect.poll(() => app.shapeCount('document')).toBe(1)
    await expect(
      page.locator('.ib-toast', { hasText: 'Added 2 files · linked from their current location' }),
    ).toBeVisible()

    const doc = page.getByTestId('document')
    await expect(doc).toContainText('PDF')
    await expect(doc).toHaveAttribute('data-pages', '12')

    const placed = await app.editor((e) => {
      const shapes = e.getCurrentPageShapes().filter((s) => s.type === 'image' || s.type === 'document')
      const image = shapes.find((s) => s.type === 'image') as unknown as {
        x: number
        y: number
        props: { w: number; h: number; assetId: string }
      }
      const card = shapes.find((s) => s.type === 'document') as unknown as {
        x: number
        y: number
        props: { w: number; h: number }
      }
      const asset = e.getAsset(image.props.assetId as never) as unknown as {
        props: { src: string }
        meta: { linkId: string }
      }
      return { image, card, src: asset.props.src, linkId: asset.meta.linkId }
    })
    expect(placed.src).toBe(`asset://link/${placed.linkId}`)
    expect([placed.image.props.w, placed.image.props.h]).toEqual([240, 160])
    expect(placed.card.props.w).toBe(320)
    expect([placed.card.x - placed.image.x, placed.card.y - placed.image.y]).toEqual([28, 28])
    // Nothing was copied: the inkboard holds links to the files where they are.
    const links = await app.fake((f, ws) => Object.values(f.links.linksOf(ws)).map((l) => l.path), await welcomeId(app))
    expect(links.sort()).toEqual([PDF, PNG].sort())

    await page.keyboard.press('Meta+z')
    await expect.poll(async () => (await app.shapeCount('image')) + (await app.shapeCount('document'))).toBe(0)
  })

  test('double-clicking a document opens it in its app', async ({ app, page }) => {
    await drop(app, [PDF])
    await page.getByTestId('doc-paged').dblclick()
    await expect.poll(() => app.fake((f) => f.links.opened.length)).toBe(1)
  })

  test('a file Inkboard does not open is only shown in Finder, from double-click and from Open', async ({
    app,
    page,
  }) => {
    await drop(app, [KEYNOTE])
    await expect.poll(() => app.shapeCount('filecard')).toBe(1)
    const p = await app.editor((e) =>
      e.pageToScreen(e.getShapePageBounds(e.getCurrentPageShapes().find((s) => s.type === 'filecard')!.id)!.center),
    )
    await page.mouse.click(p.x, p.y, { button: 'right' })
    await page.getByTestId('ctx-open').click()
    await expect(page.locator('.ib-toast', { hasText: REVEALED })).toBeVisible()
    await page.getByTestId('filecard').dblclick()
    await expect.poll(() => app.fake((f) => f.links.revealed.length)).toBe(2)
    expect(await app.fake((f) => f.links.opened.length)).toBe(0)
  })

  test('a file over 200 MB is linked but shows "Too large to display" or "too large to read"', async ({
    app,
    page,
  }) => {
    await app.fake((f) => {
      f.links.addFile('/Users/you/Movies/huge.png', { kind: 'image', size: 250_000_000, width: 4000, height: 3000 })
      f.links.addFile('/Users/you/Movies/huge.pdf', { kind: 'pdf', size: 250_000_000 })
    })
    await drop(app, ['/Users/you/Movies/huge.png', '/Users/you/Movies/huge.pdf'])
    await expect(page.getByTestId('image-too-large')).toContainText('Too large to display')
    await expect(page.getByTestId('document-too-large')).toContainText('Too large to display')
  })

  test('pasted image data is saved inside the inkboard', async ({ app, page }) => {
    await page.evaluate(async () => {
      const bytes = Uint8Array.from(
        atob('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEUlEQVR4nGPwyr/xH4QZYAwAV0IKQRFUWoMAAAAASUVORK5CYII='),
        (c) => c.charCodeAt(0),
      )
      const data = new DataTransfer()
      data.items.add(new File([bytes], 'screenshot.png', { type: 'image/png' }))
      document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    })
    await expect.poll(() => app.shapeCount('image')).toBe(1)
    const src = await app.editor((e) => (e.getAssets()[0] as unknown as { props: { src: string } }).props.src)
    expect(src).toMatch(/^asset:\/\/assets\/pasted\/img-\d{4}-\d{2}-\d{2}-[0-9a-f]+\.png$/)
  })
})

test.describe('Missing files', () => {
  test('a deleted file shows the placeholder; Locate… relinks it', async ({ app, page }) => {
    await drop(app, [PNG])
    await expect.poll(() => app.shapeCount('image')).toBe(1)
    await app.fake((f, path) => f.links.deleteFile(path), PNG)
    await refocus(app)
    const missing = page.getByTestId('missing-file')
    await expect(missing).toContainText('carnot.png')
    await expect(missing).toContainText('Item deleted or moved')
    await expect(missing).toContainText('Last seen in ~/Pictures/carnot.png')

    await app.fake((f, path) => void (f.nextFile = path), OTHER_PNG)
    await page.getByTestId('missing-locate').click()
    await expect(missing).toHaveCount(0)
    const path = await app.fake((f, ws) => Object.values(f.links.linksOf(ws))[0].path, await welcomeId(app))
    expect(path).toBe(OTHER_PNG)
  })

  test('Locate… refuses a file of another kind', async ({ app, page }) => {
    await drop(app, [PNG])
    await app.fake((f, path) => f.links.deleteFile(path), PNG)
    await refocus(app)
    await app.fake((f, path) => void (f.nextFile = path), PDF)
    await page.getByTestId('missing-locate').click()
    await expect(page.locator('.ib-toast', { hasText: 'Pick an image to replace this item' })).toBeVisible()
    await expect(page.getByTestId('missing-file')).toHaveCount(1)
  })

  test('Locate… gives the document the name, format and pages of the new file', async ({ app, page }) => {
    await drop(app, [PDF])
    await app.fake((f, path) => f.links.deleteFile(path), PDF)
    await refocus(app)
    await app.fake((f, path) => void (f.nextFile = path), DOCX)
    await page.getByTestId('missing-locate').click()
    const doc = page.getByTestId('document')
    await expect(doc).toContainText('DOCX')
    await expect(doc).toHaveAttribute('data-pages', '3')
    const props = await app.editor(
      (e) =>
        (e.getCurrentPageShapes().find((s) => s.type === 'document') as unknown as { props: { name: string } }).props,
    )
    expect(props.name).toBe('essay-draft.docx')
  })

  test('Locate… gives an image the aspect ratio of the new picture', async ({ app, page }) => {
    await drop(app, [PNG])
    await app.fake((f, path) => f.links.deleteFile(path), PNG)
    await refocus(app)
    await app.fake((f, path) => void (f.nextFile = path), OTHER_PNG)
    await page.getByTestId('missing-locate').click()
    await expect(page.getByTestId('missing-file')).toHaveCount(0)
    const image = await app.editor((e) => {
      const shape = e.getCurrentPageShapes().find((s) => s.type === 'image') as unknown as {
        props: { w: number; h: number; assetId: string }
      }
      const asset = e.getAsset(shape.props.assetId as never) as unknown as { props: { w: number; h: number } }
      return { shape: [shape.props.w, shape.props.h], asset: [asset.props.w, asset.props.h] }
    })
    expect(image).toEqual({ shape: [240, 240], asset: [800, 800] })
  })

  test('Locate… for a generated image refuses a document and links nothing', async ({ app, page }) => {
    await app.editor((e) =>
      e.putExternalContent({
        type: 'files',
        files: [new File([new Uint8Array([137, 80, 78, 71])], 'shot.png', { type: 'image/png' })],
        point: { x: 200, y: 200 },
      }),
    )
    await expect.poll(() => app.shapeCount('image')).toBe(1)
    const path = await app.editor((e) =>
      (e.getAssets()[0] as unknown as { props: { src: string } }).props.src.slice('asset://'.length),
    )
    const ws = await welcomeId(app)
    await app.fake((f, a) => f.links.deleteAsset(a.ws, a.path), { ws, path })
    await app.fake((f, p) => void (f.nextFile = p), PDF)
    await page.getByTestId('missing-locate').click()
    await expect(page.locator('.ib-toast', { hasText: 'Pick an image to replace this item' })).toBeVisible()
    expect(await app.fake((f, w) => Object.keys(f.links.linksOf(w)).length, ws)).toBe(0)
  })

  test('Remove deletes the item as one undo step', async ({ app, page }) => {
    await drop(app, [PDF])
    await app.fake((f, path) => f.links.deleteFile(path), PDF)
    await refocus(app)
    await page.getByTestId('missing-remove').click()
    await expect.poll(() => app.shapeCount('document')).toBe(0)
    await page.keyboard.press('Meta+z')
    await expect.poll(() => app.shapeCount('document')).toBe(1)
  })

  test('a file on an unplugged drive says so, and recovers when the drive is back', async ({ app, page }) => {
    const scan = '/Volumes/USB/scan.png'
    await app.fake((f, path) => f.links.addFile(path, { kind: 'image', size: 1000, width: 600, height: 400 }), scan)
    await drop(app, [scan])
    await expect.poll(() => app.shapeCount('image')).toBe(1)
    await app.fake((f, path) => {
      f.links.unplugged.add('/Volumes/USB')
      f.links.deleteFile(path)
    }, scan)
    await refocus(app)
    await expect(page.getByTestId('missing-file')).toContainText("On a drive that isn't connected")

    await app.fake((f, path) => {
      f.links.unplugged.clear()
      f.links.addFile(path, { kind: 'image', size: 1000, width: 600, height: 400 })
    }, scan)
    await refocus(app)
    await expect(page.getByTestId('missing-file')).toHaveCount(0)
  })

  test('a deleted generated file shows the placeholder at once', async ({ app, page }) => {
    await app.editor((e) =>
      e.putExternalContent({
        type: 'files',
        files: [new File([new Uint8Array([137, 80, 78, 71])], 'shot.png', { type: 'image/png' })],
        point: { x: 200, y: 200 },
      }),
    )
    await expect.poll(() => app.shapeCount('image')).toBe(1)
    const path = await app.editor((e) =>
      (e.getAssets()[0] as unknown as { props: { src: string } }).props.src.slice('asset://'.length),
    )
    await app.fake((f, a) => f.links.deleteAsset(a.ws, a.path), { ws: await welcomeId(app), path })
    await expect(page.getByTestId('missing-file')).toContainText('Item deleted or moved')
  })
})

test.describe('Clipboard between inkboards', () => {
  /** Right-clicks the middle of the first file item and picks a menu entry. */
  async function menuOnFile(app: App, testId: string) {
    const p = await app.editor((e) => {
      const shape = e.getCurrentPageShapes().find((s) => ['filecard', 'document', 'image'].includes(s.type))!
      return e.pageToScreen(e.getShapePageBounds(shape.id)!.center)
    })
    await app.page.mouse.click(p.x, p.y, { button: 'right' })
    await app.page.getByTestId(testId).click()
  }

  async function copyFilesAndOpen(app: App, name: string) {
    await app.editor(
      (e) =>
        void e.select(
          ...e
            .getCurrentPageShapes()
            .filter((s) => ['filecard', 'document', 'image'].includes(s.type))
            .map((s) => s.id),
        ),
    )
    await menuOnFile(app, 'ctx-copy')
    await app.fake((f, n) => f.workspaceCreate(n), name)
    await app.page.keyboard.press('Meta+o')
    await app.page.getByPlaceholder('Search inkboards').fill(name)
    await app.page.getByPlaceholder('Search inkboards').press('Enter')
    await expect(app.page.getByTestId('switcher')).toContainText(name)
    await app.ready()
  }

  async function pasteOnEmptyBoard(app: App) {
    const p = await app.editor((e) => e.pageToScreen({ x: 600, y: 400 }))
    await app.page.mouse.click(p.x, p.y, { button: 'right' })
    await app.page.getByTestId('ctx-paste').click()
  }

  test('pasting linked items into another inkboard links the same files there under its own ids', async ({ app }) => {
    await drop(app, [PNG, PDF])
    await expect.poll(() => app.shapeCount('document')).toBe(1)
    const source = await app.fake((f, ws) => Object.keys(f.links.linksOf(ws)), await welcomeId(app))
    await copyFilesAndOpen(app, 'Physics')
    await pasteOnEmptyBoard(app)
    await expect.poll(() => app.shapeCount('image')).toBe(1)
    await expect.poll(() => app.shapeCount('document')).toBe(1)

    const target = await app.fake((f) => f.links.linksOf(f.workspaceByName('Physics')!.manifest.id))
    expect(
      Object.values(target)
        .map((l) => l.path)
        .sort(),
    ).toEqual([PDF, PNG].sort())
    const used = await app.editor((e) => {
      const card = e.getCurrentPageShapes().find((s) => s.type === 'document') as unknown as {
        props: { ref: { linkId: string }; textPath: string }
      }
      const asset = e.getAssets()[0] as unknown as { props: { src: string }; meta: { linkId: string } }
      return {
        card: card.props.ref.linkId,
        textPath: card.props.textPath,
        src: asset.props.src,
        meta: asset.meta.linkId,
      }
    })
    expect(Object.keys(target)).toEqual(expect.arrayContaining([used.card, used.meta]))
    expect(source).not.toContain(used.card)
    expect(used.textPath).toBe(`assets/text/${used.card}.txt`)
    expect(used.src).toBe(`asset://link/${used.meta}`)
  })

  test('a pasted document whose original was deleted shows "Item deleted or moved"', async ({ app, page }) => {
    await drop(app, [PDF])
    await expect.poll(() => app.shapeCount('document')).toBe(1)
    await app.fake((f, path) => f.links.deleteFile(path), PDF)
    await copyFilesAndOpen(app, 'Chemistry')
    await pasteOnEmptyBoard(app)
    await expect(page.getByTestId('missing-file')).toContainText('Item deleted or moved')
    await expect(page.getByTestId('missing-locate')).toBeVisible()
    await expect(page.getByTestId('missing-remove')).toBeVisible()
  })

  test('a pasted record that names a PDF but points at a script is only shown in Finder', async ({ app, page }) => {
    await app.fake((f, path) => f.links.addFile(path, { kind: 'other', size: 120 }), SCRIPT)
    await app.editor(
      (e, script) =>
        void e.putExternalContent({
          type: 'tldraw',
          point: { x: 300, y: 300 },
          content: {
            schema: e.store.schema.serialize(),
            rootShapeIds: ['shape:crafted' as never],
            bindings: [],
            assets: [],
            shapes: [
              {
                id: 'shape:crafted',
                typeName: 'shape',
                type: 'filecard',
                x: 0,
                y: 0,
                rotation: 0,
                index: 'a1',
                parentId: e.getCurrentPageId(),
                isLocked: false,
                opacity: 1,
                props: {
                  w: 240,
                  h: 64,
                  kind: 'pdf',
                  name: 'Lecture notes.pdf',
                  ref: { type: 'link', linkId: 'l_9999' },
                  size: 120,
                  textPath: 'assets/text/l_9999.txt',
                },
                meta: {
                  inkClip: {
                    workspaceId: 'elsewhere',
                    record: {
                      name: 'Lecture notes.pdf',
                      kind: 'pdf',
                      path: script,
                      identity: { fileId: 1, size: 120, mtime: '' },
                    },
                  },
                },
              } as never,
            ],
          },
        }),
      SCRIPT,
    )
    await expect.poll(() => app.shapeCount('filecard')).toBe(1)
    const props = await app.editor(
      (e) =>
        (
          e.getCurrentPageShapes().find((s) => s.type === 'filecard') as unknown as {
            props: { kind: string; textPath?: string }
          }
        ).props,
    )
    expect(props).toMatchObject({ kind: 'other' })
    expect(props.textPath).toBeUndefined()
    await page.getByTestId('filecard').dblclick()
    await expect(page.locator('.ib-toast', { hasText: REVEALED })).toBeVisible()
    expect(await app.fake((f) => [f.links.opened.length, f.links.revealed.length])).toEqual([0, 1])
  })
})

test.describe('Clean up unused files', () => {
  const cleanup = (app: App) => app.page.getByTestId('cleanup-unused')

  async function openBoardSettings(app: App) {
    await app.page.getByTestId('open-settings').click()
    await app.page.getByTestId('settings-board').click()
  }

  test('forgets the links of deleted items and moves their files to the Trash after a confirm', async ({
    app,
    page,
  }) => {
    await drop(app, [PDF, DOCX])
    await expect.poll(() => app.shapeCount('document')).toBe(2)
    const ws = await welcomeId(app)
    expect(await app.fake((f, id) => Object.keys(f.links.linksOf(id)).length, ws)).toBe(2)
    await app.editor((e) => {
      const first = e.getCurrentPageShapes().find((s) => s.type === 'document')!
      e.deleteShapes([first.id])
    })
    await expect.poll(() => app.shapeCount('document')).toBe(1)

    await openBoardSettings(app)
    await cleanup(app).click()
    const dialog = page.getByTestId('confirm-dialog')
    await expect(dialog).toContainText('Move 1 unused file (2 KB) to the Trash and forget 1 link no item uses?')
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    expect(await app.fake((f, id) => Object.keys(f.links.linksOf(id)).length, ws)).toBe(2)

    await cleanup(app).click()
    await page.getByTestId('confirm-ok').click()
    await expect(page.locator('.ib-toast', { hasText: 'Moved 1 file to the Trash' })).toBeVisible()
    expect(await app.fake((f, id) => Object.keys(f.links.linksOf(id)).length, ws)).toBe(1)
    expect(await app.fake((f) => f.links.trashed.length)).toBe(1)

    await cleanup(app).click()
    await expect(page.locator('.ib-toast', { hasText: 'Nothing to clean up' })).toBeVisible()
  })
})
