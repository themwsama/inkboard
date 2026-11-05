import { Fragment, memo } from 'react'
import { activeEditor } from '../canvas/activeEditor'
import { openExternal, safeLinkUrl } from '../richtext/links'
import { openTarget } from '../search/openTarget'
import { useUi } from '../state/uiStore'
import { useWorkspace } from '../state/workspaceStore'
import { formatTime, parseTabHref, videoIdIn, videoIdOnTab, youtubeAt } from './citations'
import { parseMarkdown, type Inline } from './markdown'

/** The video a time in this reply points at: one the reply links, else the one on the open notes tab. */
function playAt(seconds: number, replyVideoId: string | null) {
  const editor = activeEditor()
  const id = replyVideoId ?? (editor ? videoIdOnTab(editor) : null)
  if (id) openExternal(youtubeAt(id, seconds))
  else useUi.getState().toast('No video link found on this tab', 'close')
}

function InlineNode({ node, videoId, onVideo }: { node: Inline; videoId: string | null; onVideo: boolean }) {
  const tabs = useWorkspace((s) => s.manifest?.tabs)
  switch (node.type) {
    case 'text':
      return <>{node.text}</>
    case 'code':
      return <code>{node.text}</code>
    case 'strong':
      return <strong>{node.text}</strong>
    case 'em':
      return <em>{node.text}</em>
    case 'time': {
      // A time is a button only where a video is in play; anywhere else `[12:30]` is just text.
      if (!onVideo && !videoId) return <>{`[${node.text}]`}</>
      return (
        <button
          type="button"
          className="ib-cite"
          aria-label={`Play at ${formatTime(node.seconds)}`}
          onClick={() => playAt(node.seconds, videoId)}
        >
          {node.text}
        </button>
      )
    }
    case 'link': {
      if (node.href.startsWith('inkboard:')) {
        // Internal only: an unknown tab, or any other inkboard: form, stays plain text.
        const cite = parseTabHref(node.href)
        const tab = cite && tabs?.find((t) => t.id === cite.tabId)
        if (!cite || !tab) return <>{node.text}</>
        return (
          <button
            type="button"
            className="ib-cite"
            aria-label={`Open tab ${tab.title}`}
            onClick={() => void openTarget(cite.tabId, cite.shapeId)}
          >
            {node.text}
          </button>
        )
      }
      // Only web and mail links open, and only in the browser; the webview never navigates.
      const url = safeLinkUrl(node.href)
      if (!url) return <>{node.text}</>
      return (
        <a
          href={url}
          onClick={(e) => {
            e.preventDefault()
            openExternal(url)
          }}
        >
          {node.text}
        </a>
      )
    }
  }
}

interface Video {
  videoId: string | null
  onVideo: boolean
}

function Inlines({ nodes, video }: { nodes: Inline[]; video: Video }) {
  return nodes.map((node, i) => <InlineNode key={i} node={node} {...video} />)
}

/** An agent reply rendered as React text nodes; nothing in it is parsed as HTML. */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const onVideo = useWorkspace(
    (s) => !!s.manifest?.tabs.find((t) => t.id === s.activeTabId)?.title.startsWith('Video: '),
  )
  const video: Video = { videoId: videoIdIn(text), onVideo }
  return (
    <div className="ib-md">
      {parseMarkdown(text).map((block, i) => (
        <Fragment key={i}>
          {block.type === 'p' && (
            <p>
              <Inlines nodes={block.inlines} video={video} />
            </p>
          )}
          {block.type === 'code' && (
            <pre>
              <code>{block.text}</code>
            </pre>
          )}
          {(block.type === 'ul' || block.type === 'ol') &&
            (() => {
              const List = block.type
              return (
                <List>
                  {block.items.map((item, j) => (
                    <li key={j}>
                      <Inlines nodes={item} video={video} />
                    </li>
                  ))}
                </List>
              )
            })()}
        </Fragment>
      ))}
    </div>
  )
})
