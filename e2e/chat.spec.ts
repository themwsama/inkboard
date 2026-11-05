// The "Chat" flow (09 §3): send, streaming render, activity line, stop, collapse and reopen, ⌘J.
// The agents are the fake core's pretend Claude Code and Codex (src/ipc/fake/fakeAgents.ts); the
// real CLIs and their recorded streams are covered by integration test 3 (src-tauri/tests/fake_agents.rs).
import type { Page } from '@playwright/test'
import { expect, test } from './app'

const panel = (page: Page) => page.getByTestId('chat-panel')
const composer = (page: Page) => panel(page).getByRole('textbox', { name: 'Message' })
const replies = (page: Page) => panel(page).getByTestId('agent-message')

async function ask(page: Page, text: string) {
  await composer(page).fill(text)
  await composer(page).press('Enter')
}

test.beforeEach(async ({ app }) => {
  await app.open()
})

test('asking about a tab streams an answer from its mirror, with both agents', async ({ app, page }) => {
  await app.activeTab().dblclick()
  await page.getByRole('textbox', { name: 'Tab name' }).fill('Lecture 1')
  await page.getByRole('textbox', { name: 'Tab name' }).press('Enter')
  await expect(panel(page)).toContainText('ask me anything about')
  await expect(panel(page).getByTestId('chat-context')).toHaveText('Tab: Lecture 1')

  await app.fake((f) => {
    f.agents.stepMs = 150
  })
  await ask(page, "What's on my Lecture 1 tab?")
  await expect(panel(page).locator('.ib-msg-user')).toHaveText("What's on my Lecture 1 tab?")
  await expect(composer(page)).toHaveValue('')
  await expect(panel(page).getByRole('status')).toHaveText('Claude Code is thinking…')
  await expect(panel(page).getByRole('button', { name: 'Stop' })).toBeVisible()
  await expect(replies(page).last()).toContainText('read tabs/getting-started.md')
  await expect(panel(page).getByRole('status')).toHaveCount(0, { timeout: 10_000 })
  const reply = replies(page).last()
  await expect(reply).toContainText('Claude Code · in Welcome')
  await expect(reply.locator('strong')).toHaveText('Lecture 1')
  await expect(reply.locator('li')).toHaveCount(2)
  await expect(panel(page).getByRole('button', { name: 'Send' })).toBeVisible()
  const tabId = await app.activeTab().getAttribute('data-tab-id')
  expect(await app.fake((f) => f.agents.sent.map((s) => [s.agent, s.context.tabId]))).toEqual([['claude', tabId]])

  await app.fake((f) => {
    f.agents.stepMs = 10
  })
  await panel(page).getByRole('radio', { name: 'Codex' }).click()
  await expect(panel(page).locator('.ib-sysline')).toHaveText(
    'Switched to Codex. Same inkboard, separate conversation.',
  )
  await expect(replies(page)).toHaveCount(0)
  await ask(page, "What's on my Lecture 1 tab?")
  await expect(replies(page).last()).toContainText('Codex here. On Lecture 1 I see:')
  await expect(replies(page).last()).toContainText('Codex · in Welcome')
  expect(await app.fake((f) => f.workspaceByName('Welcome')!.manifest.agent)).toBe('codex')

  await panel(page).getByRole('radio', { name: 'Claude Code' }).click()
  await expect(replies(page)).toHaveCount(1)
  await expect(replies(page)).toContainText('Claude Code here.')
  expect(app.errors).toEqual([])
})

test('Stop ends a reply and keeps what streamed', async ({ page }) => {
  await ask(page, 'FAKE_SLOW explain everything')
  await expect(replies(page).last()).toContainText('Let me look')
  await composer(page).fill('typing goes on')
  await composer(page).press('Enter')
  await expect(composer(page)).toHaveValue('typing goes on')
  await panel(page).getByRole('button', { name: 'Stop' }).click()
  await expect(replies(page).last()).toContainText('Stopped')
  await expect(panel(page).getByRole('status')).toHaveCount(0)
  await composer(page).press('Enter')
  await expect(panel(page).locator('.ib-msg-user').last()).toHaveText('typing goes on')
})

test('errors show as the agent’s message with the fix command', async ({ app, page }) => {
  await ask(page, 'FAKE_AUTH hello')
  await expect(replies(page).last().getByRole('alert')).toHaveText(
    "Claude Code isn't logged in. Open Terminal, run claude and log in.",
  )
  await expect(replies(page).last().locator('code')).toHaveText('claude')
  await app.fake((f) => {
    f.agents.status.claude = { installed: false }
  })
  await ask(page, 'hello')
  await expect(replies(page).last().getByRole('alert')).toContainText("Claude Code isn't installed. Install:")
  await expect(replies(page).last().locator('code')).toHaveText('npm i -g @anthropic-ai/claude-code')
})

test('the hide control, the robot, ⌘J and the menu collapse and reopen the chat', async ({ app, page }) => {
  const robot = page.getByRole('button', { name: 'Open chat (⌘J)' })
  await expect(robot).toHaveCount(0)
  // The menu goes first: a menu event right after the same ⌘J key is the key's own echo and is dropped.
  await app.menu('toggle-chat')
  await expect(robot).toBeVisible()
  await robot.click()
  await expect(robot).toHaveCount(0)
  await expect(composer(page)).toBeFocused()

  await panel(page).getByRole('button', { name: 'Hide chat (⌘J)' }).click()
  await expect(page.locator('.ib-app')).toHaveClass(/no-chat/)
  await expect(robot).toBeVisible()
  await page.keyboard.press('Meta+j')
  await expect(robot).toHaveCount(0)
  await page.keyboard.press('Meta+j')
  await expect(robot).toBeVisible()
})

test('the selection chip and suggestions follow the canvas selection', async ({ app, page }) => {
  await expect(panel(page).locator('.ib-chip-suggest')).toHaveText([
    'Make a mind map of my notes',
    'Turn this tab into a study sheet',
  ])
  await app.editor((e) => void e.selectAll())
  await expect(panel(page).getByTestId('chat-context')).toContainText('Selection: 1 sheet')
  await expect(panel(page).locator('.ib-chip-suggest')).toHaveText(['Explain this', 'Make a diagram from this'])
  await panel(page).locator('.ib-chip-suggest').first().click()
  await expect(panel(page).locator('.ib-msg-user')).toHaveText('Explain this')
  const selection = await app.fake((f) => f.agents.sent[0].context.selection)
  expect(selection).toHaveLength(1)
  expect(selection[0].kind).toBe('sheet')
  expect(selection[0].text).toMatch(/^Welcome to Inkboard\n/)
})

test('switching inkboard adds a note and keeps each inkboard’s conversation', async ({ app, page }) => {
  await ask(page, 'hello')
  await expect(replies(page)).toHaveCount(1)
  await app.fake((f) => f.workspaceCreate('History'))
  await page.keyboard.press('Meta+o')
  await page.getByTestId('switcher-item').filter({ hasText: 'History' }).click()
  await expect(panel(page).locator('.ib-sysline')).toHaveText("Switched to History. I only see this inkboard's files.")
  await expect(replies(page)).toHaveCount(0)
  await page.getByTestId('switcher').click()
  await page.getByTestId('switcher-item').filter({ hasText: 'Welcome' }).click()
  await expect(replies(page)).toHaveCount(1)
})

test('New chat starts over and is off while a reply streams', async ({ app, page }) => {
  const newChat = panel(page).getByRole('button', { name: 'New chat' })
  await ask(page, 'hello')
  await expect(replies(page)).toHaveCount(1)
  await ask(page, 'FAKE_SLOW explain everything')
  await expect(newChat).toBeDisabled()
  await panel(page).getByRole('button', { name: 'Stop' }).click()
  await expect(newChat).toBeEnabled()
  await newChat.click()
  await expect(panel(page).locator('.ib-sysline')).toHaveText(
    'New chat with Claude Code. The earlier conversation is kept in the inkboard folder.',
  )
  await expect(replies(page)).toHaveCount(0)
  expect(await app.fake((f) => f.agents.archived.length)).toBe(1)
})

test('a streaming reply does not pull a reader who scrolled up, and is announced when done', async ({ app, page }) => {
  await app.fake((f) => {
    f.agents.stepMs = 5
  })
  for (let i = 0; i < 6; i++) {
    await ask(page, `Question ${i}`)
    await expect(panel(page).getByRole('button', { name: 'Send' })).toBeVisible()
  }
  const body = panel(page).locator('.ib-chat-body')
  const scroll = () => body.evaluate((el) => ({ top: el.scrollTop, max: el.scrollHeight - el.clientHeight }))
  const first = await scroll()
  expect(first.max).toBeGreaterThan(0)
  expect(first.max - first.top).toBeLessThan(2)
  // The body is not a live region; a hidden status says when a reply finishes.
  await expect(body).not.toHaveAttribute('aria-live', /./)

  await app.fake((f) => {
    f.agents.stepMs = 80
  })
  await ask(page, 'One more')
  await expect(panel(page).getByRole('button', { name: 'Stop' })).toBeVisible()
  await body.evaluate((el) => (el.scrollTop = 0))
  await expect(replies(page)).toHaveCount(7)
  await expect(panel(page).getByTestId('chat-announce')).toHaveText('Claude Code replied')
  expect((await scroll()).top).toBe(0)
})
