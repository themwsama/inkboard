import { expect, test, type Page } from '@playwright/test'

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

async function startEditing(page: Page) {
  await page.evaluate(() => {
    const ed = (window as any).editor
    ed.select('shape:t1')
    ed.setEditingShape('shape:t1')
  })
  await page.locator('.tl-rich-text[contenteditable="true"], [contenteditable="true"].ProseMirror').first().waitFor()
  await page.waitForTimeout(100)
}

test('Inkboard TipTap extensions work inside tldraw text shapes', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  await page.goto('/?spike=s3')
  await page.locator('.tl-shape').first().waitFor()
  await startEditing(page)
  const k = page.keyboard
  await k.press(`${MOD}+a`)
  await k.press('Backspace')
  // Docs-style input rules (04 §3.4).
  await k.type('# Title')
  await k.press('Enter')
  await k.type('- bullet one')
  await k.press('Enter')
  await k.press('Enter')
  await k.type('1. first')
  await k.press('Enter')
  await k.press('Enter')
  await k.type('[] task one')
  await k.press('Enter')
  await k.press('Enter')
  await k.type('a -> b -- c sizeword markword')
  // Font size in px via the Docs shortcut (3 steps up from 13 px).
  const tt = () => page.evaluateHandle(() => (window as any).editor.getRichTextEditor())
  await page.evaluate(() => {
    const t = (window as any).editor.getRichTextEditor()
    const text = t.state.doc.textContent as string
    let from = -1
    t.state.doc.descendants((n: any, pos: number) => {
      if (n.isText && n.text.includes('sizeword')) from = pos + n.text.indexOf('sizeword')
    })
    t.commands.setTextSelection({ from, to: from + 'sizeword'.length })
    return text
  })
  for (let i = 0; i < 3; i++) await k.press(`${MOD}+Shift+Period`)
  // Highlight colour + ink colour via commands (the toolbar will call these).
  await page.evaluate(() => {
    const t = (window as any).editor.getRichTextEditor()
    let from = -1
    t.state.doc.descendants((n: any, pos: number) => {
      if (n.isText && n.text.includes('markword')) from = pos + n.text.indexOf('markword')
    })
    t.chain().setTextSelection({ from, to: from + 'markword'.length }).toggleHighlight({ color: 'yellow' }).setColor('red').run()
  })
  void tt
  const editingHtml = await page.evaluate(() => (window as any).editor.getRichTextEditor().getHTML())
  console.log('editing html', editingHtml)
  // Leave edit mode; tldraw re-renders the shape from props.richText with the same extensions.
  await k.press('Escape')
  await page.waitForTimeout(300)
  const out = await page.evaluate(() => {
    const ed = (window as any).editor
    const shape = ed.getShape('shape:t1')
    const el = document.querySelector('.tl-shape[data-shape-type="text"] .tl-rich-text') as HTMLElement
    return {
      editing: ed.getEditingShapeId(),
      richText: JSON.stringify(shape.props.richText),
      html: el?.innerHTML ?? '',
      h: ed.getShapePageBounds('shape:t1').h,
    }
  })
  console.log('rendered html', out.html)
  console.log('shape height', out.h)
  console.log('errors', JSON.stringify(errors))
  expect(out.editing).toBeNull()
  for (const [what, re] of [
    ['heading', /<h1[^>]*>Title<\/h1>/],
    ['bullet list', /<ul[^>]*><li[^>]*><p[^>]*>bullet one/],
    ['ordered list', /<ol[^>]*><li[^>]*><p[^>]*>first/],
    ['task list', /data-type="taskList"[\s\S]*task one/],
    ['arrow + em dash', /a → b — c/],
    ['font size px', /font-size: 16px[^>]*>sizeword/],
    ['highlight colour', /<mark[^>]*data-color="yellow"[^>]*>[\s\S]*markword/],
    ['ink colour', /color: (red|rgb\(255, 0, 0\))[\s\S]*markword|markword[\s\S]*color: red/],
  ] as const) {
    expect(out.html, what).toMatch(re)
  }
  expect(out.richText).toContain('"fontSize":"16px"')
  expect(out.richText).toContain('"taskItem"')
  expect(errors).toEqual([])
})
