// A document's pages on the board (07 §6). Paged shows one page fitted in the item; scroll stacks
// every page and draws only those near the view. Pages are drawn sharper as the board zooms in.
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type RefObject } from 'react'
import { stopEventPropagation, useEditor, useValue, type Editor, type TLShapeId } from 'tldraw'
import { DOC_BAR_H, DOC_PAGE_GAP, DOC_SCROLL_SAVE_MS, DOCUMENT_H, DOCUMENT_W } from '../../app/constants'
import { logError } from '../../ipc/errors'
import { Icon } from '../../ui/Icon'
import { DocBar } from './DocBar'
import { acquireDocument, drawPage, type OpenDocument } from './pdfDocuments'
import type { DocumentMode, DocumentShape } from './types'

/** Device pixels per page pixel are rounded to this many, so a resize redraws in steps, not per frame. */
const RENDER_STEP_PX = 128
/** Pages drawn beyond the ones in view while scrolling. */
const SCROLL_OVERSCAN = 1

type Loaded = { key: string; doc: OpenDocument } | { key: string; failed: true } | { key: string }

function useOpenDocument(linkId: string, version: number): Loaded {
  const key = `${linkId}@${version}`
  const [state, setState] = useState<Loaded>({ key })
  useEffect(() => {
    const { opening, release } = acquireDocument(linkId, version)
    let live = true
    opening.then(
      (doc) => live && setState({ key, doc }),
      (e: unknown) => {
        logError('show a document', e)
        if (live) setState({ key, failed: true })
      },
    )
    return () => {
      live = false
      release()
    }
  }, [key, linkId, version])
  return state.key === key ? state : { key }
}

/** Device pixels per page pixel: the zoom rounded up to a power of two, times the screen's density. */
function useDensity(editor: Editor): number {
  return useValue(
    'document density',
    () => 2 ** Math.ceil(Math.log2(Math.max(editor.getZoomLevel(), 1 / 8))) * (window.devicePixelRatio || 1),
    [editor],
  )
}

const clampPage = (n: number, pages: number) => Math.min(Math.max(Math.round(n), 1), Math.max(pages, 1))

/** Changes that only move the view (page turns, the first fit) are not undo steps. */
function quietly(editor: Editor, id: TLShapeId, props: Partial<DocumentShape['props']>) {
  editor.run(() => editor.updateShape({ id, type: 'document', props }), { history: 'ignore' })
}

function PageCanvas({ doc, n, width, density }: { doc: OpenDocument; n: number; width: number; density: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const pixels = Math.ceil((width * density) / RENDER_STEP_PX) * RENDER_STEP_PX
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const job = drawPage(doc, n, canvas, pixels, 1)
    job.done.then(
      () => canvas.setAttribute('data-drawn', 'true'),
      (e: unknown) => logError(`draw page ${n} of a document`, e),
    )
    return job.cancel
  }, [doc, n, pixels])
  return <canvas ref={ref} className="ib-doc-canvas" data-page={n} />
}

interface ViewProps {
  doc: OpenDocument
  width: number
  height: number
  density: number
}

function PagedView({ doc, page, width, height, density }: ViewProps & { page: number }) {
  const pageW = Math.max(1, Math.min(width - 2 * DOC_PAGE_GAP, (height - 2 * DOC_PAGE_GAP) / doc.aspect))
  return (
    <div className="ib-doc-paged" data-testid="doc-paged">
      <div className="ib-doc-page" style={{ width: pageW, height: pageW * doc.aspect }}>
        <PageCanvas key={page} doc={doc} n={page} width={pageW} density={density} />
      </div>
    </div>
  )
}

interface ScrollViewProps extends ViewProps {
  shapeId: TLShapeId
  startPage: number
  /** Set by the view: scrolls to a page. */
  jumpRef: RefObject<((page: number) => void) | null>
  onSeen(page: number): void
}

/** Scrolls with the wheel or trackpad only while the item is selected; otherwise the board pans. */
function useWheelWhenSelected(el: RefObject<HTMLDivElement | null>, editor: Editor, shapeId: TLShapeId) {
  useEffect(() => {
    const scroller = el.current
    if (!scroller) return
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) return // pinch and ⌘-scroll zoom the board
      if (!editor.getSelectedShapeIds().includes(shapeId)) return
      if (scroller.scrollHeight <= scroller.clientHeight) return
      e.stopPropagation()
    }
    scroller.addEventListener('wheel', onWheel, { passive: true })
    return () => scroller.removeEventListener('wheel', onWheel)
  }, [el, editor, shapeId])
}

function ScrollView({ doc, width, height, density, shapeId, startPage, jumpRef, onSeen }: ScrollViewProps) {
  const editor = useEditor()
  const el = useRef<HTMLDivElement>(null)
  const pageW = Math.max(1, width - 2 * DOC_PAGE_GAP)
  const pageH = pageW * doc.aspect
  const pitch = pageH + DOC_PAGE_GAP
  const [top, setTop] = useState((startPage - 1) * pitch)
  const seen = useRef(startPage)
  useWheelWhenSelected(el, editor, shapeId)

  // Opening, or a new page size after a resize: keep the page in view at the top.
  useLayoutEffect(() => {
    const scroller = el.current
    if (!scroller) return
    scroller.scrollTop = (seen.current - 1) * pitch
    setTop(scroller.scrollTop)
  }, [pitch])

  useLayoutEffect(() => {
    jumpRef.current = (page) => {
      if (el.current) el.current.scrollTop = (page - 1) * pitch
    }
    return () => {
      jumpRef.current = null
    }
  }, [jumpRef, pitch])

  const onScroll = () => {
    const scroller = el.current
    if (!scroller) return
    setTop(scroller.scrollTop)
    // The page in view is the one across the top third of the item.
    seen.current = clampPage(Math.floor((scroller.scrollTop + height / 3) / pitch) + 1, doc.pages)
    onSeen(seen.current)
  }
  // Dragging the scroll bar scrolls; anywhere else a press selects and drags the item.
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.nativeEvent.offsetX > e.currentTarget.clientWidth) stopEventPropagation(e)
  }

  const first = Math.max(1, Math.floor(top / pitch) + 1 - SCROLL_OVERSCAN)
  const last = Math.min(doc.pages, Math.ceil((top + height) / pitch) + SCROLL_OVERSCAN)
  const near = Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => first + i)
  return (
    <div className="ib-doc-scroll" ref={el} onScroll={onScroll} onPointerDown={onPointerDown} data-testid="doc-scroll">
      <div className="ib-doc-stack" style={{ height: doc.pages * pitch + DOC_PAGE_GAP }}>
        {near.map((n) => (
          <div
            key={n}
            className="ib-doc-page"
            style={{ top: DOC_PAGE_GAP + (n - 1) * pitch, left: DOC_PAGE_GAP, width: pageW, height: pageH }}
          >
            <PageCanvas doc={doc} n={n} width={pageW} density={density} />
          </div>
        ))}
      </div>
    </div>
  )
}

function Note({ text }: { text: string }) {
  return (
    <div className="ib-doc-note">
      <Icon name="file" size={20} />
      <span>{text}</span>
    </div>
  )
}

/** A new item takes its first page's shape once, while it still has the default size. */
function useFitToFirstPage(editor: Editor, shapeId: TLShapeId, doc: OpenDocument | undefined) {
  useEffect(() => {
    const shape = editor.getShape<DocumentShape>(shapeId)
    if (!doc || !shape || shape.props.w !== DOCUMENT_W || shape.props.h !== DOCUMENT_H) return
    const h = Math.round((DOCUMENT_W - 2 * DOC_PAGE_GAP) * doc.aspect + 2 * DOC_PAGE_GAP) + DOC_BAR_H
    if (h !== shape.props.h) quietly(editor, shapeId, { h })
  }, [editor, shapeId, doc])
}

export function DocumentView({ shape, linkId, version }: { shape: DocumentShape; linkId: string; version: number }) {
  const editor = useEditor()
  const { w, h, kind, name, mode, page } = shape.props
  const loaded = useOpenDocument(linkId, version)
  const doc = 'doc' in loaded ? loaded.doc : undefined
  const pages = doc?.pages ?? 0
  const density = useDensity(editor)
  const [seen, setSeen] = useState(page)
  const jumpRef = useRef<((page: number) => void) | null>(null)
  const saveTimer = useRef<number | undefined>(undefined)
  useFitToFirstPage(editor, shape.id, doc)
  useEffect(() => () => window.clearTimeout(saveTimer.current), [])

  const shown = clampPage(mode === 'scroll' ? seen : page, pages)
  const goTo = (n: number) => {
    const target = clampPage(n, pages)
    if (mode === 'scroll') jumpRef.current?.(target)
    else if (target !== page) quietly(editor, shape.id, { page: target })
  }
  const setMode = (next: DocumentMode) => {
    if (next === mode) return
    setSeen(shown)
    editor.markHistoryStoppingPoint('document view')
    editor.updateShape({ id: shape.id, type: 'document', props: { mode: next, page: shown } })
  }
  // The page scrolled to is saved once scrolling stops, so the item reopens there.
  const onSeen = (n: number) => {
    setSeen(n)
    window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => {
      const current = editor.getShape<DocumentShape>(shape.id)
      if (current && current.props.page !== n) quietly(editor, shape.id, { page: n })
    }, DOC_SCROLL_SAVE_MS)
  }

  const bodyH = Math.max(1, h - DOC_BAR_H)
  let body
  if ('failed' in loaded) body = <Note text="Can't show the pages · double-click to open" />
  else if (!doc) body = <Note text="Opening pages…" />
  else if (mode === 'scroll' && pages > 1) {
    body = (
      <ScrollView
        doc={doc}
        width={w}
        height={bodyH}
        density={density}
        shapeId={shape.id}
        startPage={shown}
        jumpRef={jumpRef}
        onSeen={onSeen}
      />
    )
  } else body = <PagedView doc={doc} page={shown} width={w} height={bodyH} density={density} />

  return (
    <div
      className="ib-doc"
      style={{ width: w, height: h }}
      title="Double-click to open"
      data-testid="document"
      data-mode={mode}
      data-page={doc ? shown : undefined}
      data-pages={doc ? pages : undefined}
    >
      <div className="ib-doc-body" style={{ height: bodyH }}>
        {body}
      </div>
      <DocBar
        kind={kind}
        name={name}
        w={w}
        ready={doc !== undefined}
        page={shown}
        pages={pages}
        mode={mode}
        onPage={goTo}
        onMode={setMode}
      />
    </div>
  )
}
