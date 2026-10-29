// Phase 4 acceptance: both chat agents draw a mind map and one undo removes the call.
import { expect, test } from './app'

test('Claude Code and Codex mind maps each save and undo in one step', async ({ app, page }) => {
  await app.open()
  const composer = page.getByTestId('chat-panel').getByRole('textbox', { name: 'Message' })
  const original = await app.shapeCount()
  for (const agent of ['Claude Code', 'Codex'] as const) {
    await page.getByTestId('chat-panel').getByRole('radio', { name: agent }).click()
    await composer.fill('Make a mind map of my notes')
    await composer.press('Enter')
    await expect.poll(() => app.shapeCount('geo'), { timeout: 15_000 }).toBe(3)
    expect(await app.shapeCount('arrow')).toBe(2)
    await expect.poll(() => app.fake((fake) => fake.mcpReplies.length)).toBe(agent === 'Claude Code' ? 1 : 2)
    expect(await app.fake((fake) => typeof fake.mcpReplies.at(-1)?.previewData)).toBe('string')
    await page.locator('.ib-canvas[data-testid="canvas"]').click({ position: { x: 5, y: 5 } })
    await page.keyboard.press('Meta+z')
    await expect.poll(() => app.shapeCount()).toBe(original)
  }
  expect(app.errors).toEqual([])
})

test('a call to another tab opens it with one undoable edit', async ({ app, page }) => {
  await app.open()
  await page.getByRole('button', { name: 'New tab' }).click()
  const manifest = await app.fake((fake) => fake.workspaceByName('Welcome')!.manifest)
  const target = manifest.tabs.at(-1)!.id
  await app.tabs().first().click()
  await app.fake(
    (fake, { workspaceId, tabId }) =>
      fake.canvasCall(workspaceId, tabId, 'add_shape', { tab: tabId, kind: 'rectangle', label: 'Other tab' }),
    { workspaceId: manifest.id, tabId: target },
  )
  await expect(app.activeTab()).toHaveAttribute('data-tab-id', target)
  expect(await app.shapeCount('geo')).toBe(1)
  await page.keyboard.press('Meta+z')
  await expect.poll(() => app.shapeCount('geo')).toBe(0)
  expect(app.errors).toEqual([])
})

test('a just-created tab accepts the next canvas call before the sidebar refreshes', async ({ app, page }) => {
  await app.open()
  const workspaceId = await app.fake((fake) => fake.workspaceByName('Welcome')!.manifest.id)
  const tab = await app.fake((fake, id) => fake.tabCreate(id, 'Summary'), workspaceId)
  await app.fake(
    (fake, { workspaceId, tabId }) =>
      fake.canvasCall(workspaceId, tabId, 'add_shape', { tab: tabId, kind: 'ellipse', label: 'Fresh tab' }),
    { workspaceId, tabId: tab.id },
  )
  await expect(app.activeTab()).toHaveAttribute('data-tab-id', tab.id)
  expect(await app.shapeCount('geo')).toBe(1)
  await page.keyboard.press('Meta+z')
  await expect.poll(() => app.shapeCount('geo')).toBe(0)
  expect(app.errors).toEqual([])
})

test('an expired call leaves the canvas alone', async ({ app }) => {
  await app.open()
  const workspaceId = await app.fake((fake) => fake.workspaceByName('Welcome')!.manifest.id)
  const tabId = (await app.activeTab().getAttribute('data-tab-id'))!
  await expect(
    app.fake(
      (fake, { workspaceId, tabId }) =>
        fake.canvasCall(workspaceId, tabId, 'add_shape', { tab: tabId, kind: 'rectangle' }, 0),
      { workspaceId, tabId },
    ),
  ).rejects.toThrow(/timed out before editing/)
  expect(await app.shapeCount('geo')).toBe(0)
})

test('a preview failure reports the saved diagram without inviting a duplicate', async ({ app, page }) => {
  await app.open()
  await app.editor((editor) => {
    Object.defineProperty(editor, 'toImage', {
      value: async () => {
        throw new Error('preview failed')
      },
    })
  })
  const workspaceId = await app.fake((fake) => fake.workspaceByName('Welcome')!.manifest.id)
  const tabId = (await app.activeTab().getAttribute('data-tab-id'))!
  const result = await app.fake(
    (fake, { workspaceId, tabId }) =>
      fake.canvasCall(workspaceId, tabId, 'add_diagram', {
        tab: tabId,
        layout: 'flow',
        nodes: [
          { id: 'one', label: 'One' },
          { id: 'two', label: 'Two' },
        ],
        edges: [{ from: 'one', to: 'two' }],
      }),
    { workspaceId, tabId },
  )
  expect(result.previewError).toMatch(/saved/)
  expect(await app.shapeCount('geo')).toBe(2)
  await page.keyboard.press('Meta+z')
  await expect.poll(() => app.shapeCount('geo')).toBe(0)
})

test('sheet, text, shape, arrow, pen, update, delete and image calls save with one undo each', async ({
  app,
  page,
}) => {
  await app.open()
  const workspaceId = await app.fake((fake) => fake.workspaceByName('Welcome')!.manifest.id)
  const tabId = (await app.activeTab().getAttribute('data-tab-id'))!
  const call = (tool: string, args: Record<string, unknown>) =>
    app.fake(
      (fake, input) => fake.canvasCall(input.workspaceId, input.tabId, input.tool, { tab: input.tabId, ...input.args }),
      { workspaceId, tabId, tool, args },
    )
  const sheetsBefore = await app.shapeCount('sheet')
  const sheet = await call('add_sheet', { markdown: '# Notes\n1. Intro\n2. Method\n- [ ] Check' })
  const sheetId = (sheet.ids as string[])[0]
  expect(await app.shapeCount('sheet')).toBe(sheetsBefore + 1)
  await call('append_to_sheet', { sheet: sheetId, markdown: 'A final detail' })
  expect(
    await app.editor((editor, id) => JSON.stringify(editor.getCurrentPageShapes().find((s) => s.id === id)), sheetId),
  ).toContain('A final detail')
  await page.keyboard.press('Meta+z')
  expect(
    await app.editor((editor, id) => JSON.stringify(editor.getCurrentPageShapes().find((s) => s.id === id)), sheetId),
  ).not.toContain('A final detail')
  await page.keyboard.press('Meta+z')
  await expect.poll(() => app.shapeCount('sheet')).toBe(sheetsBefore)

  const text = await call('add_text', { text: 'Explanation' })
  expect(
    await app.editor((editor, id) => editor.getCurrentPageShapes().some((s) => s.id === id), text.id as string),
  ).toBe(true)
  await page.keyboard.press('Meta+z')
  await expect.poll(() => app.shapeCount('text')).toBe(0)

  const first = await call('add_shape', { kind: 'ellipse', label: 'Start' })
  const second = await call('add_shape', { kind: 'rectangle', label: 'End' })
  const arrow = await call('add_arrow', { from: first.id, to: second.id })
  expect(await app.shapeCount('arrow')).toBe(1)
  expect(
    await app.editor(
      (editor, id) =>
        Object.values(editor.store.getStoreSnapshot().store).filter(
          (record) => record.typeName === 'binding' && record.fromId === id,
        ).length,
      arrow.id as string,
    ),
  ).toBe(2)
  await page.keyboard.press('Meta+z')
  await expect.poll(() => app.shapeCount('arrow')).toBe(0)

  const pen = await call('add_drawing', {
    color: 'green',
    strokes: [
      {
        points: [
          [0, 0],
          [40, 30],
          [80, 0],
        ],
      },
      {
        points: [
          [0, 60],
          [80, 60],
        ],
      },
    ],
  })
  expect(pen.ids).toHaveLength(2)
  expect(typeof pen.previewData, 'the agent gets a picture of its drawing').toBe('string')
  expect(await app.shapeCount('draw')).toBe(2)
  await page.keyboard.press('Meta+z')
  await expect.poll(() => app.shapeCount('draw')).toBe(0)

  const updated = await call('update_shape', { id: first.id, label: 'Changed', w: 10 })
  expect(updated.w as number).toBeGreaterThanOrEqual(24)
  await page.keyboard.press('Meta+z')
  expect(
    await app.editor(
      (editor, id) => JSON.stringify(editor.getCurrentPageShapes().find((s) => s.id === id)),
      first.id as string,
    ),
  ).toContain('Start')
  const deleted = await call('delete_shape', { ids: [first.id, second.id] })
  expect(deleted.deleted).toBe(2)
  await page.keyboard.press('Meta+z')
  await expect.poll(() => app.shapeCount('geo')).toBe(2)

  const asset = await app.fake((fake, id) => fake.assetSave(id, new Uint8Array([1]), 'sample.png'), workspaceId)
  await call('place_image', { path: asset.path })
  expect(await app.shapeCount('image')).toBe(1)
  await page.keyboard.press('Meta+z')
  await expect.poll(() => app.shapeCount('image')).toBe(0)
  expect(app.errors).toEqual([])
})

test('all diagram layouts draw a PNG without overlapping nodes', async ({ app, page }) => {
  await app.open()
  const workspaceId = await app.fake((fake) => fake.workspaceByName('Welcome')!.manifest.id)
  const tabId = (await app.activeTab().getAttribute('data-tab-id'))!
  const nodes = [
    { id: 'one', label: 'A fairly long topic name' },
    { id: 'two', label: 'Second idea' },
    { id: 'three', label: 'Third idea' },
  ]
  for (const layout of ['mindmap', 'flow', 'tree', 'timeline', 'cycle', 'grid'] as const) {
    const edges =
      layout === 'cycle' || layout === 'grid'
        ? []
        : layout === 'mindmap'
          ? [{ from: 'two', to: 'one' }]
          : [
              { from: 'one', to: 'two' },
              { from: 'two', to: 'three' },
            ]
    const result = await app.fake(
      (fake, input) =>
        fake.canvasCall(input.workspaceId, input.tabId, 'add_diagram', {
          tab: input.tabId,
          layout: input.layout,
          near: 'empty',
          nodes: input.nodes,
          edges: input.edges,
        }),
      { workspaceId, tabId, layout, nodes, edges },
    )
    expect(typeof result.previewData).toBe('string')
    expect(await app.shapeCount('geo')).toBe(3)
    expect(await app.shapeCount('arrow')).toBe(
      layout === 'grid' ? 0 : layout === 'cycle' ? 3 : layout === 'mindmap' ? 1 : 2,
    )
    const bounds = await app.editor((editor) =>
      editor
        .getCurrentPageShapes()
        .filter((shape) => shape.type === 'geo')
        .map((shape) => editor.getShapePageBounds(shape.id)!),
    )
    for (let i = 0; i < bounds.length; i++)
      for (let j = i + 1; j < bounds.length; j++)
        expect(
          bounds[i].x + bounds[i].w <= bounds[j].x ||
            bounds[j].x + bounds[j].w <= bounds[i].x ||
            bounds[i].y + bounds[i].h <= bounds[j].y ||
            bounds[j].y + bounds[j].h <= bounds[i].y,
          `${layout}: ${JSON.stringify(bounds)}`,
        ).toBe(true)
    await page.keyboard.press('Meta+z')
    await expect.poll(() => app.shapeCount('geo')).toBe(0)
  }
  expect(app.errors).toEqual([])
})
