// A block split across two sheets keeps `continued: true` on its second half, so underflow can
// rejoin the halves into one block (04 §3.5 step 3).
import { Extension } from '@tiptap/core'

export const Continuation = Extension.create({
  name: 'continuation',
  addGlobalAttributes() {
    return [
      {
        types: ['paragraph', 'heading'],
        attributes: {
          continued: {
            default: false,
            keepOnSplit: false,
            parseHTML: (el) => el.getAttribute('data-continued') === 'true',
            renderHTML: (attrs) => (attrs.continued ? { 'data-continued': 'true' } : {}),
          },
        },
      },
    ]
  },
})
