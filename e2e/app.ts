// Shared fixture: a fresh fake core per test, opened on the Welcome inkboard (09 §3).
import { test as base, expect, type Page } from '@playwright/test'

export interface AppOptions {
  flagState: string
}

export interface OpenOptions {
  tour?: boolean
  rootMissing?: boolean
}

export class App {
  readonly errors: string[] = []

  constructor(
    readonly page: Page,
    private readonly flagState: string,
  ) {
    page.on('pageerror', (e) => this.errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error') this.errors.push(m.text())
    })
  }

  async open({ tour = false, rootMissing = false }: OpenOptions = {}) {
    const params = new URLSearchParams({ flags: this.flagState })
    if (!tour) params.set('tour', 'seen')
    if (rootMissing) params.set('root', 'missing')
    await this.page.goto(`/?${params}`)
    if (!rootMissing) await this.ready()
  }

  /** Waits for the canvas of the active tab. */
  async ready() {
    await expect(this.page.getByTestId('board')).toBeVisible()
    await this.page.waitForFunction(() => !!window.__inkboardEditor)
  }

  /** Hides the chat panel (⌘J) and waits for the canvas to take its room. */
  async hideChat() {
    await this.page.keyboard.press('Meta+j')
    await expect(this.page.getByRole('button', { name: 'Open chat (⌘J)' })).toBeVisible()
    await expect.poll(async () => (await this.page.locator('.ib-app-chat').boundingBox())?.width ?? 0).toBe(0)
  }

  tabs() {
    return this.page.getByTestId('tab')
  }

  activeTab() {
    return this.page.locator('[data-testid="tab"][aria-selected="true"]')
  }

  sheets() {
    return this.page.getByTestId('sheet')
  }

  /** Runs `fn` with the active tldraw editor in the page. */
  editor<T, A = undefined>(fn: (editor: NonNullable<Window['__inkboardEditor']>, arg: A) => T, arg?: A) {
    return this.page.evaluate(
      ([source, a]) => {
        const editor = window.__inkboardEditor
        if (!editor) throw new Error('no active editor')
        return new Function('editor', 'arg', `return (${source})(editor, arg)`)(editor, a) as T
      },
      [fn.toString(), arg] as const,
    )
  }

  fake<T, A = undefined>(fn: (fake: NonNullable<Window['__inkboardFake']>, arg: A) => T, arg?: A) {
    return this.page.evaluate(
      ([source, a]) => {
        const fake = window.__inkboardFake
        if (!fake) throw new Error('no fake core')
        return new Function('fake', 'arg', `return (${source})(fake, arg)`)(fake, a) as T
      },
      [fn.toString(), arg] as const,
    )
  }

  /** Emits a native menu action, as the core does when a menu item is chosen. */
  menu(id: string) {
    return this.fake((fake, menuId) => fake.emit('menu-action', { id: menuId }), id)
  }

  async shapeCount(type?: string) {
    return this.editor(
      (e, t) => e.getCurrentPageShapes().filter((s: { type: string }) => !t || s.type === t).length,
      type,
    )
  }

  /** Screen point of a page point. */
  toScreen(x: number, y: number) {
    return this.editor((e, p) => e.pageToScreen(p), { x, y })
  }

  /** Drags the mouse through page points with the current tool. */
  async drag(points: { x: number; y: number }[]) {
    const [first, ...rest] = await Promise.all(points.map((p) => this.toScreen(p.x, p.y)))
    await this.page.mouse.move(first.x, first.y)
    await this.page.mouse.down()
    for (const p of rest) await this.page.mouse.move(p.x, p.y, { steps: 4 })
    await this.page.mouse.up()
  }

  tool() {
    return this.editor((e) => e.getCurrentToolId())
  }

  /** Page bounds of every sheet, top to bottom. */
  sheetBounds() {
    return this.editor((e) =>
      e
        .getCurrentPageShapes()
        .filter((s) => s.type === 'sheet')
        .map((s) => {
          const b = e.getShapePageBounds(s.id)!
          return { id: s.id as string, x: b.x, y: b.y, w: b.w, h: b.h }
        })
        .sort((a, b) => a.y - b.y),
    )
  }

  /** The writing area of the sheet at `index` in top-to-bottom order (DOM order is paint order). */
  async sheetWriting(index: number) {
    const sheets = await this.sheetBounds()
    return this.page.locator(`[data-shape-id="${sheets[index].id}"] [data-testid="sheet-writing"]`)
  }

  /** Pastes plain text into the focused element, as ⌘V would. */
  async pasteText(text: string) {
    await this.page.evaluate((t) => {
      const data = new DataTransfer()
      data.setData('text/plain', t)
      const target = document.activeElement ?? document.body
      target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    }, text)
  }

  /**
   * Clicks inside a sheet's writing area on rule line `line` (0 = first), computed from the shape.
   * A new sheet rises in with a scale, and a click during it lands on another line, so wait it out.
   */
  async clickSheetLine(line: number, sheetIndex = 0) {
    await this.page.evaluate(() => {
      const frames = Array.from(document.querySelectorAll('.ib-sheet-frame'))
      return Promise.all(frames.flatMap((f) => f.getAnimations().map((a) => a.finished)))
    })
    const point = await this.editor(
      (e, { line: l, sheetIndex: i }) => {
        const sheets = e
          .getCurrentPageShapes()
          .filter((s) => s.type === 'sheet')
          .sort((a, b) => a.y - b.y)
        const sheet = sheets[i] as unknown as { x: number; y: number; props: { w: number } }
        const k = sheet.props.w / 816
        const p = e.pageToScreen({ x: sheet.x + (96 + 40) * k, y: sheet.y + (96 + 16 * (l + 0.5)) * k })
        return { x: p.x, y: p.y }
      },
      { line, sheetIndex },
    )
    await this.page.mouse.click(point.x, point.y)
  }
}

export const test = base.extend<AppOptions & { app: App }>({
  flagState: ['all-on', { option: true }],
  app: async ({ page, flagState }, use) => {
    await use(new App(page, flagState))
  },
})

/** Clipboard access for copy and paste flows. WebKit grants reading only; writing needs no grant there. */
export const clipboardAccess = {
  permissions: async ({ browserName }: { browserName: string }, use: (permissions: string[]) => Promise<void>) =>
    use(browserName === 'webkit' ? ['clipboard-read'] : ['clipboard-read', 'clipboard-write']),
}

export { expect }
