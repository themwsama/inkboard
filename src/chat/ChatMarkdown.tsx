import { Fragment, memo } from 'react'
import { openExternal, safeLinkUrl } from '../richtext/links'
import { parseMarkdown, type Inline } from './markdown'

function InlineNode({ node }: { node: Inline }) {
  switch (node.type) {
    case 'text':
      return <>{node.text}</>
    case 'code':
      return <code>{node.text}</code>
    case 'strong':
      return <strong>{node.text}</strong>
    case 'em':
      return <em>{node.text}</em>
    case 'link': {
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

function Inlines({ nodes }: { nodes: Inline[] }) {
  return nodes.map((node, i) => <InlineNode key={i} node={node} />)
}

/** An agent reply rendered as React text nodes; nothing in it is parsed as HTML. */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="ib-md">
      {parseMarkdown(text).map((block, i) => (
        <Fragment key={i}>
          {block.type === 'p' && (
            <p>
              <Inlines nodes={block.inlines} />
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
                      <Inlines nodes={item} />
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
