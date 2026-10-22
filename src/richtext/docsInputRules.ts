// Google-Docs auto-formatting at line start, triggered by the space (01 §9, 04 §3.4).
// Only these rules and tldraw's Typography (-> and --) run: see `ENABLED_INPUT_RULES`.
import { Extension, textblockTypeInputRule, wrappingInputRule } from '@tiptap/core'

export const DocsInputRules = Extension.create({
  name: 'docsInputRules',
  addInputRules() {
    const { nodes } = this.editor.schema
    return [
      wrappingInputRule({ find: /^\s*([-*])\s$/, type: nodes.bulletList }),
      wrappingInputRule({ find: /^(1)[.)]\s$/, type: nodes.orderedList }),
      wrappingInputRule({ find: /^\[( ?)\]\s$/, type: nodes.taskItem, getAttributes: () => ({ checked: false }) }),
      textblockTypeInputRule({ find: /^##\s$/, type: nodes.heading, getAttributes: { level: 2 } }),
      textblockTypeInputRule({ find: /^#\s$/, type: nodes.heading, getAttributes: { level: 1 } }),
    ]
  },
})

export const ENABLED_INPUT_RULES = ['docsInputRules', 'typography']
