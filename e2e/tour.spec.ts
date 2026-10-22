import { expect, test } from './app'

test('the tour shows on first launch and Next walks all five steps', async ({ app, page }) => {
  await app.open({ tour: true })
  await app.ready()
  const tour = page.getByTestId('tour')
  await expect(tour).toBeVisible()
  await expect(tour).toContainText('1 of 5')
  for (let i = 2; i <= 5; i++) {
    await page.getByTestId('tour-next').click()
    await expect(tour).toContainText(`${i} of 5`)
  }
  await page.getByTestId('tour-next').click()
  await expect(tour).toHaveCount(0)
  await expect.poll(() => app.fake((f) => f.settingsGet().then((s) => s.tourSeen))).toBe(true)
})

test('Skip closes the tour and remembers it', async ({ app, page }) => {
  await app.open({ tour: true })
  await app.ready()
  await page.getByTestId('tour-skip').click()
  await expect(page.getByTestId('tour')).toHaveCount(0)
  await expect.poll(() => app.fake((f) => f.settingsGet().then((s) => s.tourSeen))).toBe(true)
})

test('Esc closes the tour', async ({ app, page }) => {
  await app.open({ tour: true })
  await app.ready()
  await expect(page.getByTestId('tour')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('tour')).toHaveCount(0)
})

test('Help → Show tour runs it again', async ({ app, page }) => {
  await app.open()
  await app.ready()
  await expect(page.getByTestId('tour')).toHaveCount(0)
  await app.menu('show-tour')
  await expect(page.getByTestId('tour')).toBeVisible()
})

test('the tour starts once a missing notes folder is chosen', async ({ app, page }) => {
  await app.open({ tour: true, rootMissing: true })
  await expect(page.getByTestId('tour')).toHaveCount(0)
  await app.fake((f) => {
    f.nextFolder = '/Users/you/Notes'
  })
  await page.getByTestId('choose-root').click()
  await app.ready()
  await expect(page.getByTestId('tour')).toContainText('1 of 5')
})
