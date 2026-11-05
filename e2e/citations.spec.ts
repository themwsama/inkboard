// Chat citations (F3 of 12): an agent's tab link opens the tab and selects the item, a time opens the video.
import { expect, test } from './app'

test('a tab citation opens the tab and item; a time opens the video at that second', async ({ app, page }) => {
  await app.open()
  const first = (await app.activeTab().getAttribute('data-tab-id'))!
  await page.getByTestId('new-tab').click()
  await expect(app.tabs()).toHaveCount(2)
  const second = (await app.activeTab().getAttribute('data-tab-id'))!
  await app.editor((editor) => {
    editor.createShape({ type: 'geo', id: 'shape:cited1' as never, x: 300, y: 200, props: { w: 160, h: 60 } })
    editor.select('shape:cited1' as never)
  })
  const composer = page.getByTestId('chat-panel').getByRole('textbox', { name: 'Message' })
  await composer.fill('FAKE_CITE please')
  await composer.press('Enter')
  const reply = page.getByTestId('agent-message').last()
  const tabButton = reply.getByRole('button', { name: /^Open tab / })
  await expect(tabButton).toBeVisible({ timeout: 10_000 })
  await expect(reply.getByRole('button', { name: 'Open tab Ghost' })).toHaveCount(0)
  await expect(reply).toContainText('Ghost')
  await expect(reply.getByRole('button', { name: 'Play at 1:23' })).toBeVisible()
  await expect(reply.getByRole('button', { name: 'Play at 1:02:05' })).toBeVisible()

  await app.tabs().first().click()
  await expect(app.activeTab()).toHaveAttribute('data-tab-id', first)
  await tabButton.click()
  await expect(app.activeTab()).toHaveAttribute('data-tab-id', second)
  await expect.poll(() => app.editor((e) => e.getOnlySelectedShape()?.id)).toBe('shape:cited1')

  await page.evaluate(() => {
    const w = window as unknown as { __opened: string[] }
    w.__opened = []
    window.open = ((url: string) => void w.__opened.push(url)) as never
  })
  await reply.getByRole('button', { name: 'Play at 1:23' }).click()
  await reply.getByRole('button', { name: 'Play at 1:02:05' }).click()
  expect(await page.evaluate(() => (window as unknown as { __opened: string[] }).__opened)).toEqual([
    'https://www.youtube.com/watch?v=capCapCap01&t=83s',
    'https://www.youtube.com/watch?v=capCapCap01&t=3725s',
  ])
  expect(app.errors).toEqual([])
})
