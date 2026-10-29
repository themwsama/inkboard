// The chat's state as pure functions: conversations, streaming replies, suggestions and chips (05 §9).
import type { AgentId, ChatDeltaEvent, ChatMessage } from '../ipc/types'

/** A message (with the agent's last stderr lines when it failed), or a centered note about an app
 * event (switching agent or inkboard). */
export type ChatEntry =
  { kind: 'message'; message: ChatMessage; detail?: string } | { kind: 'system'; id: string; text: string }

/** The reply that is streaming now. */
export interface PendingReply {
  runId: string
  text: string
  activity: string[]
}

export interface Conversation {
  entries: ChatEntry[]
  pending: PendingReply | null
  /** History was read from the inkboard folder. */
  loaded: boolean
}

export const EMPTY_CONVERSATION: Conversation = { entries: [], pending: null, loaded: false }

export const conversationKey = (workspaceId: string, agent: AgentId): string => `${workspaceId}/${agent}`

let localId = 0

/** A message made in the UI: the user's own, or an error that never reached the core. */
export function localMessage(role: ChatMessage['role'], text: string, error?: string): ChatMessage {
  localId += 1
  return { id: `local_${localId}`, role, text, error, at: new Date().toISOString() }
}

export function systemEntry(text: string): ChatEntry {
  localId += 1
  return { kind: 'system', id: `sys_${localId}`, text }
}

/** Saved history goes first; anything shown before it loaded stays after it. */
export function withHistory(conversation: Conversation, history: ChatMessage[]): Conversation {
  const saved: ChatEntry[] = history.map((message) => ({ kind: 'message', message }))
  return { ...conversation, entries: [...saved, ...conversation.entries], loaded: true }
}

export function withEntry(conversation: Conversation, entry: ChatEntry): Conversation {
  return { ...conversation, entries: [...conversation.entries, entry] }
}

export function startReply(conversation: Conversation, runId: string): Conversation {
  return { ...conversation, pending: { runId, text: '', activity: [] } }
}

/** One `chat-delta` event. Events of another run are ignored. */
export function applyDelta(conversation: Conversation, delta: ChatDeltaEvent): Conversation {
  const pending = conversation.pending
  if (!pending || pending.runId !== delta.runId) return conversation
  switch (delta.kind) {
    case 'text':
      return { ...conversation, pending: { ...pending, text: pending.text + delta.text } }
    case 'tool':
      return { ...conversation, pending: { ...pending, activity: [...pending.activity, delta.line] } }
    case 'done':
      return { ...withEntry(conversation, { kind: 'message', message: delta.message }), pending: null }
    case 'error': {
      const entry: ChatEntry = {
        kind: 'message',
        message: delta.message,
        ...(delta.detail ? { detail: delta.detail } : {}),
      }
      return { ...withEntry(conversation, entry), pending: null }
    }
  }
}

const DRAWING_PROMPTS = {
  selection: ['Explain this', 'Make a diagram from this'],
  tab: ['Make a mind map of my notes', 'Turn this tab into a study sheet'],
} as const

const READING_PROMPTS = {
  selection: ['Explain this', 'Summarize this'],
  tab: ['Summarize this tab', 'Quiz me on this tab'],
} as const

const VIDEO_PROMPTS = ['Summarize the video', 'What did the video say about …'] as const

/** A suggestion that ends in "…" is a start the user finishes in the composer, not a message. */
export const isDraftPrompt = (text: string) => text.endsWith('…')

/**
 * Two prompts per context (05 §9): with a selection, about it; on a video's notes tab (only with
 * `youtubeImport`), about the video; otherwise about the tab. Drawing prompts need the canvas tools.
 */
export function suggestions(hasSelection: boolean, canDraw: boolean, onVideo = false): readonly [string, string] {
  const prompts = canDraw ? DRAWING_PROMPTS : READING_PROMPTS
  if (hasSelection) return prompts.selection
  return onVideo ? VIDEO_PROMPTS : prompts.tab
}

const KIND_NAMES: Record<string, readonly [string, string]> = {
  sheet: ['sheet', 'sheets'],
  text: ['text box', 'text boxes'],
  geo: ['shape', 'shapes'],
  draw: ['drawing', 'drawings'],
  arrow: ['arrow', 'arrows'],
  image: ['image', 'images'],
  filecard: ['file', 'files'],
}
const ITEM_NAMES = ['item', 'items'] as const

/** `<n> <type>` for the selection chip, or null when nothing is selected. */
export function selectionLabel(kinds: readonly string[]): string | null {
  if (kinds.length === 0) return null
  const same = kinds.every((k) => k === kinds[0])
  const [one, many] = (same && KIND_NAMES[kinds[0]]) || ITEM_NAMES
  return `${kinds.length} ${kinds.length === 1 ? one : many}`
}

/** Enter sends; Shift+Enter, or Enter while composing an IME character, adds to the text. */
export function isSendKey(event: { key: string; shiftKey: boolean; isComposing?: boolean }): boolean {
  return event.key === 'Enter' && !event.shiftKey && !event.isComposing
}
