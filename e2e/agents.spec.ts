// Settings → Agents (01 §13) and the way back from a run that failed on login (01 §15).
import type { Page } from '@playwright/test'
import { expect, test } from './app'

const row = (page: Page, agent: string) => page.getByTestId(`agent-${agent}`)
const panel = (page: Page) => page.getByTestId('chat-panel')
const focusWindow = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('focus')))

async function openAgents(page: Page) {
  await page.getByTestId('open-settings').click()
  await page.getByTestId('settings-agents').click()
}

test.beforeEach(async ({ app }) => {
  await app.open()
})

test('each agent shows its account and connection, and a login is checked again on return', async ({ app, page }) => {
  await app.fake((f) => {
    f.agents.status.codex = { installed: true, version: 'codex-cli 0.163.0', loggedIn: false }
  })
  await openAgents(page)
  await expect(row(page, 'claude').getByRole('status')).toHaveText('Connected')
  await expect(row(page, 'claude')).toContainText('you@example.com · Pro · 2.1.308 (Claude Code)')
  await expect(row(page, 'claude').getByRole('button', { name: 'Log in…' })).toHaveCount(0)
  await expect(row(page, 'codex').getByRole('status')).toHaveText('Not logged in')

  await row(page, 'codex').getByRole('button', { name: 'Log in…' }).click()
  await expect.poll(() => app.fake((f) => f.agents.logins)).toEqual(['codex'])
  await app.fake((f) => {
    f.agents.status.codex = { installed: true, version: 'codex-cli 0.163.0', loggedIn: true, account: 'ChatGPT' }
  })
  await focusWindow(page)
  await expect(row(page, 'codex').getByRole('status')).toHaveText('Connected')
  await expect(row(page, 'codex')).toContainText('ChatGPT · codex-cli 0.163.0')
  expect(app.errors).toEqual([])
})

test('a missing agent shows the install command and Check again picks it up', async ({ app, page }) => {
  await app.fake((f) => {
    f.agents.status.claude = { installed: false }
  })
  await openAgents(page)
  await expect(row(page, 'claude').getByRole('status')).toHaveText('Not installed')
  await expect(row(page, 'claude').locator('code')).toHaveText('npm i -g @anthropic-ai/claude-code')
  await app.fake((f) => {
    f.agents.status.claude = { installed: true, loggedIn: true, account: 'you@example.com · Pro' }
  })
  await row(page, 'claude').getByRole('button', { name: 'Check again' }).click()
  await expect(row(page, 'claude').getByRole('status')).toHaveText('Connected')
})

test('a reply that failed on login offers to log in, check again, or open the agent settings', async ({
  app,
  page,
}) => {
  await panel(page).getByRole('textbox', { name: 'Message' }).fill('FAKE_AUTH hello')
  await panel(page).getByRole('textbox', { name: 'Message' }).press('Enter')
  const actions = panel(page).getByTestId('reconnect-actions')
  await expect(actions).toHaveCount(1)

  await actions.getByRole('button', { name: 'Log in…' }).click()
  await expect.poll(() => app.fake((f) => f.agents.logins)).toEqual(['claude'])
  await actions.getByRole('button', { name: 'Check again' }).click()
  await expect(panel(page)).toContainText('Claude Code is connected. Send your message again.')

  await actions.getByRole('button', { name: 'Agent settings' }).click()
  await expect(page.getByTestId('settings-agents')).toHaveAttribute('aria-selected', 'true')
  await expect(row(page, 'claude').getByRole('status')).toHaveText('Connected')
  expect(app.errors).toEqual([])
})
