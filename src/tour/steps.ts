// The first-launch tour (01 §15): five coach marks, skippable, replayed from Help → Show tour.
import type { Keymap } from '../ipc/types'

export interface TourStep {
  id: string
  /** CSS selector of the element the mark points at. */
  target: string
  title: string
  body: string
}

export function tourSteps(keymap: Keymap): TourStep[] {
  const k = (tool: keyof Keymap) => keymap[tool].toUpperCase()
  return [
    {
      id: 'tools',
      target: '[data-tour="toolbar"]',
      title: 'Tools and keys',
      body: `Pick a tool here or press its key: ${k('select')} select, ${k('pen')} pen, ${k('eraser')} eraser, ${k('text')} text, ${k('shape')} shapes, ${k('arrow')} arrow. Keys 1–5 switch the ink color.`,
    },
    {
      id: 'sheet',
      target: '[data-testid="sheet"]',
      title: 'Type on a lined sheet',
      body: `Click a line and start typing. "# " makes a heading, "- " a list, "[] " a checklist. When a sheet is full, text flows onto the next one. Press ${k('sheet')} to add a sheet.`,
    },
    {
      id: 'tabs',
      target: '[data-tour="tabs"]',
      title: 'Tabs',
      body: 'Each tab is its own endless canvas. Double-click a tab to rename it, right-click for more. ⌘T adds a tab, ⌘1–9 jumps to one.',
    },
    {
      id: 'inkboards',
      target: '[data-tour="switcher"]',
      title: 'Inkboards',
      body: 'An inkboard is a folder of tabs in your notes folder. Switch or create one here, or press ⌘O.',
    },
    {
      id: 'settings',
      target: '[data-tour="settings"]',
      title: 'Settings',
      body: 'Board colors, tool keys and features live in Settings (⌘,). You can replay this tour from Help → Show tour.',
    },
  ]
}
