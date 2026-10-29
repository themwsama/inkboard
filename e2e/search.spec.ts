// Search (Phase 6): ⌘F finds on the tab, ⌘⇧F finds across the inkboard and opens the hit.
import { expect, test } from './app'

async function addText(app: import('./app').App, label: string, x: number, y: number) {
  await app.editor(
    (editor, args) => {
      editor.createShape({
        type: 'geo',
        x: args.x,
        y: args.y,
        props: {
          w: 160,
          h: 60,
          richText: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: args.label }] }] },
        },
      })
    },
    { label, x, y },
  )
}

test('⌘F counts matches on the tab and Enter steps through them', async ({ app, page }) => {
  await app.open()
  await addText(app, 'Entropy grows', 100, 100)
  await addText(app, 'Heat engine', 100, 300)
  await addText(app, 'Entropy of mixing', 100, 500)
  await page.keyboard.press('Meta+f')
  const bar = page.getByTestId('find-bar')
  await bar.getByRole('textbox', { name: 'Find on this tab' }).fill('entropy')
  await expect(bar.getByTestId('find-count')).toHaveText('1 of 2')
  const selected = () => app.editor((e) => e.getOnlySelectedShape()?.y)
  await expect.poll(selected).toBe(100)
  await bar.getByRole('textbox').press('Enter')
  await expect(bar.getByTestId('find-count')).toHaveText('2 of 2')
  await expect.poll(selected).toBe(500)
  await bar.getByRole('textbox').press('Shift+Enter')
  await expect(bar.getByTestId('find-count')).toHaveText('1 of 2')
  await bar.getByRole('textbox').fill('nothing here')
  await expect(bar.getByTestId('find-count')).toHaveText('No matches')
  await bar.getByRole('textbox').press('Escape')
  await expect(bar).toHaveCount(0)
  expect(app.errors).toEqual([])
})

test('⌘⇧F finds across tabs and opens the hit on its tab', async ({ app, page }) => {
  await app.open()
  await page.getByTestId('new-tab').click()
  await expect(app.tabs()).toHaveCount(2)
  const second = (await app.activeTab().getAttribute('data-tab-id'))!
  await addText(app, 'Carnot cycle', 300, 200)
  await expect
    .poll(() => app.fake((f, id) => JSON.stringify(f.workspaceByName('Welcome')!.boards.get(id)?.tldraw ?? {}), second))
    .toContain('Carnot')
  await app.tabs().first().click()
  await page.keyboard.press('Meta+Shift+f')
  const panel = page.getByTestId('search-panel')
  await panel.getByRole('textbox', { name: 'Find in Inkboard' }).fill('carn')
  const results = panel.getByRole('list', { name: 'Results' }).getByRole('button')
  await expect(results).toHaveCount(1)
  await expect(results.first().locator('mark')).toHaveText('Carn')
  await panel.getByRole('textbox').press('Enter')
  await expect(panel).toHaveCount(0)
  await expect(app.activeTab()).toHaveAttribute('data-tab-id', second)
  await expect.poll(() => app.editor((e) => e.getOnlySelectedShape()?.x)).toBe(300)
  await page.keyboard.press('Meta+Shift+f')
  await panel.getByRole('textbox').fill('zzzz')
  await expect(panel.getByText('No results')).toBeVisible()
})
