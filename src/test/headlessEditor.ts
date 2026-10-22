// A tldraw editor with Inkboard's shapes and tools, without a canvas, for unit tests (09 §1).
import { createTLStore, defaultBindingUtils, defaultShapeUtils, defaultTools, Editor } from 'tldraw'
import { SHAPE_UTILS, TOOLS } from '../shapes'

const replaced = new Set<string>(SHAPE_UTILS.map((u) => u.type))
export const ALL_TEST_SHAPE_UTILS = [...defaultShapeUtils.filter((u) => !replaced.has(u.type)), ...SHAPE_UTILS]

export function headlessEditor(): Editor {
  const shapeUtils = ALL_TEST_SHAPE_UTILS
  const editor = new Editor({
    shapeUtils,
    bindingUtils: defaultBindingUtils,
    tools: [...defaultTools.filter((t) => t.id !== 'select'), ...TOOLS],
    store: createTLStore({ shapeUtils, bindingUtils: defaultBindingUtils }),
    getContainer: () => document.body,
  })
  return editor
}
