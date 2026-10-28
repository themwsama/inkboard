import { useEffect, useState, type Ref } from 'react'
import { cx } from '../ui/cx'
import { Icon } from '../ui/Icon'
import { isSendKey } from './chatModel'

interface ComposerProps {
  streaming: boolean
  onSend(text: string): void
  onStop(): void
  ref?: Ref<HTMLTextAreaElement>
  /** Text a suggestion put into the composer; a new `key` replaces what is there. */
  draft?: { text: string; key: number }
}

/** Enter sends, Shift+Enter adds a line. While a reply streams typing goes on, the button stops it. */
export function Composer({ streaming, onSend, onStop, ref, draft }: ComposerProps) {
  const [text, setText] = useState('')
  useEffect(() => {
    if (draft) setText(draft.text)
  }, [draft])
  const isEmpty = !text.trim()
  const send = () => {
    if (streaming || isEmpty) return
    onSend(text)
    setText('')
  }
  return (
    <div className="ib-composer">
      <textarea
        ref={ref}
        rows={1}
        aria-label="Message"
        placeholder="Ask about this inkboard…"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (!isSendKey({ key: e.key, shiftKey: e.shiftKey, isComposing: e.nativeEvent.isComposing })) return
          e.preventDefault()
          send()
        }}
      />
      <button
        type="button"
        className={cx('ib-send', streaming && 'is-stop', isEmpty && !streaming && 'is-empty')}
        aria-label={streaming ? 'Stop' : 'Send'}
        title={streaming ? 'Stop' : 'Send'}
        onClick={streaming ? onStop : send}
      >
        <Icon name={streaming ? 'stop' : 'send'} size={16} key={streaming ? 'stop' : 'send'} />
      </button>
    </div>
  )
}
