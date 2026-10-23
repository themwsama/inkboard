// The bar under a document's pages (07 §6): its badge and name, the pager and the paged / scroll
// switch. Its controls never start a drag on the board; the badge and name do, like the item.
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { stopEventPropagation, useEditor, type Editor } from 'tldraw'
import { DOC_BAR_MODES_W, DOC_BAR_NAME_W } from '../../app/constants'
import { IconButton } from '../../ui/Button'
import { cx } from '../../ui/cx'
import type { DocumentKind, DocumentMode } from './types'

const BADGES: Record<DocumentKind, string> = { pdf: 'PDF', docx: 'DOCX' }

interface PagerProps {
  page: number
  pages: number
  onPage(page: number): void
}

/**
 * Keys typed in the box are the box's own. tldraw listens on its container, below React's root, so
 * React's stopPropagation comes too late: Esc would clear the selection and arrows would nudge.
 */
function useOwnKeys(editor: Editor) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const input = ref.current
    if (!input) return
    const own = (e: Event) => editor.markEventAsHandled(e)
    input.addEventListener('keydown', own)
    input.addEventListener('keyup', own)
    return () => {
      input.removeEventListener('keydown', own)
      input.removeEventListener('keyup', own)
    }
  }, [editor])
  return ref
}

/** ‹ [3] of 12 › — the arrows step a page; the number box jumps to the page typed. */
export function Pager({ page, pages, onPage }: PagerProps) {
  const [draft, setDraft] = useState<string | null>(null)
  const inputRef = useOwnKeys(useEditor())
  // Enter goes to the page typed. Esc or leaving the box puts back the page shown.
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation() // digits are ink shortcuts on the window
    if (e.key === 'Enter') {
      const n = Number.parseInt(draft ?? '', 10)
      if (Number.isFinite(n)) onPage(n)
      e.currentTarget.blur()
    }
    if (e.key === 'Escape') e.currentTarget.blur()
  }
  return (
    <div className="ib-pager" onPointerDown={stopEventPropagation} data-testid="doc-pager">
      <IconButton
        icon="chevron"
        label="Previous page"
        size={16}
        className="ib-pager-prev"
        disabled={page <= 1}
        onClick={() => onPage(page - 1)}
        data-testid="doc-prev"
      />
      <label className="ib-pager-field">
        <input
          ref={inputRef}
          aria-label="Page number"
          inputMode="numeric"
          size={String(pages).length}
          value={draft ?? String(page)}
          onChange={(e) => setDraft(e.target.value.replace(/\D/g, ''))}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={() => setDraft(null)}
          onKeyDown={onKeyDown}
          data-testid="doc-page-input"
        />
        <span className="ib-pager-total">of {pages}</span>
      </label>
      <IconButton
        icon="chevron"
        label="Next page"
        size={16}
        className="ib-pager-next"
        disabled={page >= pages}
        onClick={() => onPage(page + 1)}
        data-testid="doc-next"
      />
    </div>
  )
}

interface ModeSwitchProps {
  mode: DocumentMode
  onMode(mode: DocumentMode): void
}

export function ModeSwitch({ mode, onMode }: ModeSwitchProps) {
  return (
    <div className="ib-docmode" role="group" aria-label="Page view" onPointerDown={stopEventPropagation}>
      <IconButton
        icon="page"
        label="One page at a time"
        size={16}
        active={mode === 'paged'}
        onClick={() => onMode('paged')}
        data-testid="doc-mode-paged"
      />
      <IconButton
        icon="pages"
        label="Scroll through pages"
        size={16}
        active={mode === 'scroll'}
        onClick={() => onMode('scroll')}
        data-testid="doc-mode-scroll"
      />
    </div>
  )
}

interface DocBarProps extends PagerProps, ModeSwitchProps {
  kind: DocumentKind
  name: string
  w: number
  /** False until the pages are open: the bar then shows only the badge and name. */
  ready: boolean
}

export function DocBar({ kind, name, w, ready, page, pages, mode, onPage, onMode }: DocBarProps) {
  const badge = BADGES[kind]
  return (
    <div className={cx('ib-doc-bar', !ready && 'is-opening')}>
      <span className="ib-doc-id">
        <span className={cx('ib-badge', `ib-badge-${kind}`)}>{badge}</span>
        {(w >= DOC_BAR_NAME_W || !ready) && <span className="ib-doc-name">{name}</span>}
      </span>
      {ready && (
        <>
          <Pager page={page} pages={pages} onPage={onPage} />
          {pages > 1 && w >= DOC_BAR_MODES_W && <ModeSwitch mode={mode} onMode={onMode} />}
        </>
      )}
    </div>
  )
}
