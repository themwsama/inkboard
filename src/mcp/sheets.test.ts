import { expect, test } from 'vitest'
import { markdownDoc } from './sheets'

test('Markdown keeps consecutive numbered, task and bullet items in one list each', () => {
  const doc = markdownDoc('3. Intro\n4. Method\n5. Results\n- [ ] Read\n- [x] Done\n- First\n- Second')
  expect(doc.content?.map((block) => block.type)).toEqual(['orderedList', 'taskList', 'bulletList'])
  expect(doc.content?.[0].attrs?.start).toBe(3)
  expect(doc.content?.map((block) => block.content?.length)).toEqual([3, 2, 2])
  expect(doc.content?.[1].content?.map((item) => item.attrs?.checked)).toEqual([false, true])
})
