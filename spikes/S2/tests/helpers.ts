import type { Page } from '@playwright/test'

/** Screen-space center of the first occurrence of `word` inside the sheet with the given index. */
export async function wordCenter(page: Page, word: string, sheetIndex = 0) {
  return page.evaluate(
    ({ word, sheetIndex }) => {
      const root = document.querySelector(`.paper[data-sheet-index="${sheetIndex}"] .tiptap`)!
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const i = n.textContent!.indexOf(word)
        if (i >= 0) {
          const r = document.createRange()
          r.setStart(n, i)
          r.setEnd(n, i + word.length)
          const b = r.getBoundingClientRect()
          return { x: b.left + b.width / 2, y: b.top + b.height / 2 }
        }
      }
      throw new Error(`word ${word} not found`)
    },
    { word, sheetIndex },
  )
}

/** Text of the DOM selection's text node and the caret offset in it. */
export async function caretInfo(page: Page) {
  return page.evaluate(() => {
    const s = document.getSelection()!
    return { text: s.anchorNode?.textContent ?? '', offset: s.anchorOffset, editing: (window as any).editor.getEditingShapeId() }
  })
}

export async function sheetRect(page: Page, index = 0) {
  return page.locator(`.paper[data-sheet-index="${index}"]`).boundingBox()
}
