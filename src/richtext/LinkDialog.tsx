// ⌘K in text: add, change or remove a link (04 §3.4). WKWebView's window.prompt is unreliable.
import type { Editor as TipTapEditor } from '@tiptap/core'
import { useEffect, useState } from 'react'
import { useEditor } from 'tldraw'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { LINK_REQUEST_EVENT } from './docsKeymap'
import { safeLinkUrl } from './links'

export function LinkDialog() {
  const editor = useEditor()
  const [target, setTarget] = useState<TipTapEditor | null>(null)
  const [url, setUrl] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const container = editor.getContainer()
    const onRequest = () => {
      const tt = editor.getRichTextEditor() as TipTapEditor | null
      if (!tt) return
      setUrl((tt.getAttributes('link').href as string | undefined) ?? '')
      setError(null)
      setTarget(tt)
    }
    container.addEventListener(LINK_REQUEST_EVENT, onRequest)
    return () => container.removeEventListener(LINK_REQUEST_EVENT, onRequest)
  }, [editor])

  if (!target) return null
  const hasLink = target.isActive('link')
  const close = () => {
    setTarget(null)
    target.commands.focus()
  }
  const save = () => {
    const href = safeLinkUrl(url.trim())
    if (!href) return setError('Enter a web address, like example.com')
    const chain = target.chain().focus().extendMarkRange('link')
    if (target.state.selection.empty && !hasLink) {
      chain.insertContent({ type: 'text', text: url.trim(), marks: [{ type: 'link', attrs: { href } }] }).run()
    } else {
      chain.setLink({ href }).run()
    }
    setTarget(null)
  }
  const remove = () => {
    target.chain().focus().extendMarkRange('link').unsetLink().run()
    setTarget(null)
  }

  return (
    <Dialog
      title={hasLink ? 'Edit link' : 'Add link'}
      width={380}
      onClose={close}
      testId="link-dialog"
      footer={
        <>
          {hasLink && (
            <Button variant="ghost" onClick={remove}>
              Remove link
            </Button>
          )}
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" onClick={save} data-testid="link-save">
            Save
          </Button>
        </>
      }
    >
      <input
        className="ib-input"
        aria-label="Web address"
        placeholder="example.com"
        value={url}
        onChange={(e) => {
          setUrl(e.target.value)
          setError(null)
        }}
        onKeyDown={(e) => e.key === 'Enter' && save()}
      />
      {error && <div className="ib-field-error">{error}</div>}
    </Dialog>
  )
}
