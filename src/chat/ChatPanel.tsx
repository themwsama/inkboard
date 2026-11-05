// The chat panel (01 §10, 05 §9). Mounted only when the `chat` feature is on.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { activeEditor } from '../canvas/activeEditor'
import { AGENTS, type AgentId } from '../ipc/types'
import { useSettings } from '../state/settingsStore'
import { useUi } from '../state/uiStore'
import { activeTab, useWorkspace } from '../state/workspaceStore'
import { IconButton } from '../ui/Button'
import { Icon } from '../ui/Icon'
import { conversationKey, EMPTY_CONVERSATION, isDraftPrompt, selectionLabel, suggestions } from './chatModel'
import { useChat } from './chatStore'
import {
  AgentBubble,
  AgentPicker,
  ContextChips,
  MessageView,
  Suggestions,
  SystemLine,
  TypingIndicator,
} from './ChatParts'
import { Composer } from './Composer'
import { AGENT_LOGIN, agentSwitchedLine, inkboardSwitchedLine, repliedLine } from './copy'
import { ReconnectActions } from './ReconnectActions'
import { selectionItems, useActiveEditor, useSelectionKinds } from './selection'

/** The MCP server gives agents canvas tools when the feature is enabled. */
export const MCP_SERVER_AVAILABLE = true

export const agentOf = (value: string | undefined): AgentId => AGENTS.find((a) => a === value) ?? 'claude'

/** Adds the "Switched to X" line when another inkboard opens while the app runs (01 §3). */
function useInkboardSwitchLine(workspaceId: string | undefined, name: string, agent: AgentId) {
  const previous = useRef(workspaceId)
  useEffect(() => {
    if (!workspaceId || previous.current === workspaceId) return
    const hadOne = previous.current !== undefined
    previous.current = workspaceId
    if (hadOne) useChat.getState().note(workspaceId, agent, inkboardSwitchedLine(name))
    // Only a change of inkboard adds the line, not a rename or an agent switch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId])
}

/** How close to the bottom (px) the reader must be for new text to keep scrolling. */
const STICK_PX = 40

/** One short line for screen readers when a reply finishes; the body itself is not a live region. */
function useReplyAnnouncement(streaming: boolean, agent: AgentId) {
  const [text, setText] = useState('')
  const was = useRef(streaming)
  useEffect(() => {
    if (was.current && !streaming) setText(repliedLine(agent))
    if (streaming) setText('')
    was.current = streaming
  }, [streaming, agent])
  return text
}

/** Focuses the composer when the panel opens, and keeps the newest message in view. */
function usePanelFocus(open: boolean, scrollKey: unknown) {
  const composer = useRef<HTMLTextAreaElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const wasOpen = useRef(open)
  useEffect(() => {
    if (open && !wasOpen.current) composer.current?.focus()
    wasOpen.current = open
  }, [open])
  // Follow the stream only while the reader is at the bottom, so scrolling up to reread isn't undone.
  const stick = useRef(true)
  const onScroll = () => {
    const el = body.current
    if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight <= STICK_PX
  }
  useLayoutEffect(() => {
    const el = body.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [scrollKey])
  return { composer, body, stick, onScroll }
}

export function ChatPanel() {
  const manifest = useWorkspace((s) => s.manifest)
  const tab = useWorkspace(activeTab)
  const canDraw = useSettings((s) => s.features.mcpCanvasTools) && MCP_SERVER_AVAILABLE
  const videosOn = useSettings((s) => s.features.youtubeImport)
  const [draft, setDraft] = useState<{ text: string; key: number }>()
  const open = useUi((s) => s.chatOpen)
  const kinds = useSelectionKinds(useActiveEditor())
  const agent = agentOf(manifest?.agent)
  const workspaceId = manifest?.id
  const key = workspaceId ? conversationKey(workspaceId, agent) : ''
  const conversation = useChat((s) => s.conversations[key]) ?? EMPTY_CONVERSATION
  const inkboard = manifest?.name ?? ''
  const pending = conversation.pending
  const { composer, body, stick, onScroll } = usePanelFocus(
    open,
    `${conversation.entries.length}/${pending?.text.length}`,
  )
  const announcement = useReplyAnnouncement(!!pending, agent)

  useEffect(() => {
    if (workspaceId) void useChat.getState().open(workspaceId, agent)
  }, [workspaceId, agent])
  useInkboardSwitchLine(workspaceId, inkboard, agent)

  const send = (text: string) => {
    if (!workspaceId) return
    stick.current = true
    const context = { tabId: tab?.id ?? null, selection: selectionItems(activeEditor()) }
    void useChat.getState().send(workspaceId, agent, text, context)
  }
  const pick = (text: string) => {
    if (!isDraftPrompt(text)) return send(text)
    setDraft({ text: `${text.slice(0, -1).trimEnd()} `, key: (draft?.key ?? 0) + 1 })
    composer.current?.focus()
  }
  // A notes tab the import made (06 §3) is named "Video: <title>".
  const onVideo = videosOn && !!tab?.title.startsWith('Video: ')
  const switchAgent = (next: AgentId) => {
    if (!workspaceId) return
    useWorkspace.getState().setAgent(next)
    useChat.getState().note(workspaceId, next, agentSwitchedLine(next))
  }
  // Only the newest reply that failed on login offers the way back.
  const loginFailure = conversation.entries.findLastIndex(
    (e) => e.kind === 'message' && e.message.error === AGENT_LOGIN[agent],
  )
  const isEmpty = conversation.loaded && conversation.entries.length === 0 && !pending

  return (
    <aside className="ib-chat" aria-label="Chat" data-testid="chat-panel">
      <header className="ib-chat-head" {...(open ? { 'data-tour': 'chat' } : {})}>
        <span className="ib-chat-title">Chat</span>
        <AgentPicker value={agent} disabled={!!pending} onChange={switchAgent} />
        <IconButton
          icon="plus"
          label="New chat"
          size={16}
          disabled={!!pending || !workspaceId}
          onClick={() => workspaceId && void useChat.getState().newChat(workspaceId, agent)}
        />
        <IconButton icon="close" label="Hide chat (⌘J)" size={16} onClick={() => useUi.getState().setChatOpen(false)} />
      </header>
      <div className="ib-chat-body" ref={body} onScroll={onScroll}>
        {isEmpty && (
          <div className="ib-chat-empty">
            <Icon name="robot" size={28} />
            <div>
              ask me anything about
              <br />
              this inkboard
            </div>
          </div>
        )}
        {conversation.entries.map((entry, i) =>
          entry.kind === 'system' ? (
            <SystemLine key={entry.id} text={entry.text} />
          ) : (
            <MessageView
              key={entry.message.id}
              message={entry.message}
              agent={agent}
              inkboard={inkboard}
              detail={entry.detail}
              actions={
                i === loginFailure && workspaceId ? (
                  <ReconnectActions workspaceId={workspaceId} agent={agent} />
                ) : undefined
              }
            />
          ),
        )}
        {pending && (pending.text || pending.activity.length > 0) && (
          <AgentBubble agent={agent} inkboard={inkboard} text={pending.text} activity={pending.activity} />
        )}
        {pending && <TypingIndicator agent={agent} />}
      </div>
      <div className="ib-visually-hidden" aria-live="polite" data-testid="chat-announce">
        {announcement}
      </div>
      <footer className="ib-chat-foot">
        {!pending && <Suggestions items={suggestions(kinds.length > 0, canDraw, onVideo)} onPick={pick} />}
        <ContextChips tab={tab?.title ?? null} selection={selectionLabel(kinds)} />
        <Composer
          ref={composer}
          draft={draft}
          streaming={!!pending}
          onSend={send}
          onStop={() => workspaceId && useChat.getState().stop(workspaceId, agent)}
        />
      </footer>
    </aside>
  )
}
