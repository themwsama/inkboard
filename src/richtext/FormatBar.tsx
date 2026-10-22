// The bubble bar beside a text selection (design-system FormatBar, 01 §9).
import type { Editor as TipTapEditor } from '@tiptap/core'
import { useCallback, useEffect, useState } from 'react'
import { useEditor, useValue } from 'tldraw'
import { ColorSwatches } from '../canvas/ColorSwatches'
import { INK_LABELS, INKS } from '../canvas/palette'
import { isSheet } from '../shapes/sheet/geometry'
import { SHEET_FONTS, type SheetFont } from '../shapes/sheet/types'
import { cx } from '../ui/cx'
import { Icon } from '../ui/Icon'
import { HIGHLIGHTS, highlightVar, inkVar } from './extensions'
import { clampFontPx, currentFontPx, setFontPx, stepFontPx } from './fontSize'
import { useRichText } from './useRichText'

const FONT_LABELS: Record<SheetFont, string> = { sans: 'Sans', serif: 'Serif', hand: 'Hand' }
const MARKS = [
  { mark: 'bold', glyph: 'B', title: 'Bold (⌘B)', run: (t: TipTapEditor) => t.chain().focus().toggleBold().run() },
  {
    mark: 'italic',
    glyph: 'I',
    title: 'Italic (⌘I)',
    run: (t: TipTapEditor) => t.chain().focus().toggleItalic().run(),
  },
  {
    mark: 'underline',
    glyph: 'U',
    title: 'Underline (⌘U)',
    run: (t: TipTapEditor) => t.chain().focus().toggleUnderline().run(),
  },
  {
    mark: 'strike',
    glyph: 'S',
    title: 'Strikethrough (⌘⇧X)',
    run: (t: TipTapEditor) => t.chain().focus().toggleStrike().run(),
  },
] as const
const HIGHLIGHT_SWATCHES = HIGHLIGHTS.map((h) => ({
  id: `hl-${h}`,
  label: `${h[0].toUpperCase()}${h.slice(1)} highlight`,
}))
const INK_SWATCHES = INKS.map((id) => ({ id, label: INK_LABELS[id] }))

const keepFocus = (e: React.PointerEvent) => e.preventDefault()

/** The selection's horizontal center, top and bottom, relative to the canvas container. */
interface Anchor {
  x: number
  top: number
  bottom: number
}

/** Space kept between the bar and the canvas edges. */
const EDGE_GAP = 8

function selectionAnchor(tt: TipTapEditor, container: HTMLElement): Anchor | null {
  const { from, to, empty } = tt.state.selection
  if (empty || !tt.isFocused) return null
  const a = tt.view.coordsAtPos(from)
  const b = tt.view.coordsAtPos(to)
  const box = container.getBoundingClientRect()
  return {
    x: (Math.min(a.left, b.left) + Math.max(a.right, b.right)) / 2 - box.left,
    top: Math.min(a.top, b.top) - box.top,
    bottom: Math.max(a.bottom, b.bottom) - box.top,
  }
}

/** Centers the bar over the selection, kept inside the canvas; below the selection when there is no room above. */
function placeBar(at: Anchor, bar: { w: number; h: number }, container: HTMLElement) {
  const half = bar.w / 2
  const x = Math.max(half + EDGE_GAP, Math.min(at.x, container.clientWidth - half - EDGE_GAP))
  const below = at.top - bar.h - EDGE_GAP * 2 < 0
  return { left: x, top: below ? at.bottom : at.top, below }
}

export function FormatBar() {
  const editor = useEditor()
  const tt = useRichText()
  const sheet = useValue(
    'editing sheet',
    () => {
      const shape = editor.getEditingShape()
      return isSheet(editor, shape) ? shape : null
    },
    [editor],
  )
  const [sizeText, setSizeText] = useState('')
  const [sizeFocused, setSizeFocused] = useState(false)
  const size = tt ? currentFontPx(tt) : 0
  useEffect(() => {
    if (!sizeFocused) setSizeText(String(size))
  }, [size, sizeFocused])

  const anchor = tt && !sizeFocused ? selectionAnchor(tt, editor.getContainer()) : null
  const [pinned, setPinned] = useState<Anchor | null>(null)
  const at = sizeFocused ? pinned : anchor
  useEffect(() => {
    if (anchor) setPinned(anchor)
  }, [anchor?.x, anchor?.top, anchor?.bottom]) // eslint-disable-line react-hooks/exhaustive-deps
  // The bar's width depends on its contents (sheet fonts, link button), so follow its size.
  const [barSize, setBarSize] = useState({ w: 0, h: 0 })
  const barRef = useCallback((el: HTMLDivElement | null) => {
    if (!el) return
    const observer = new ResizeObserver(() => setBarSize({ w: el.offsetWidth, h: el.offsetHeight }))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  if (!tt || !at) return null
  const place = placeBar(at, barSize, editor.getContainer())

  const highlight = tt.getAttributes('highlight').color as string | undefined
  const color = tt.getAttributes('textStyle').color as string | undefined
  const activeHighlight = HIGHLIGHTS.find((h) => highlightVar(h) === highlight)
  const activeInk = INKS.find((i) => inkVar(i) === color) ?? 'black'

  const commitSize = () => {
    setSizeFocused(false)
    setFontPx(tt, clampFontPx(Number(sizeText) || size))
  }

  return (
    <div
      ref={barRef}
      className={cx('ib-formatbar ib-canvas-format', place.below && 'is-below')}
      role="toolbar"
      aria-label="Format"
      data-testid="formatbar"
      style={{ left: place.left, top: place.top }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {sheet && (
        <>
          <div className="ib-fontsel" role="radiogroup" aria-label="Font">
            {SHEET_FONTS.map((f) => (
              <button
                key={f}
                type="button"
                role="radio"
                aria-checked={sheet.props.font === f}
                className={cx('ib-fontopt', `ib-fontopt-${f}`, sheet.props.font === f && 'is-active')}
                onPointerDown={keepFocus}
                onClick={() => {
                  editor.markHistoryStoppingPoint('sheet font')
                  editor.updateShape({ id: sheet.id, type: 'sheet', props: { font: f } })
                }}
              >
                {FONT_LABELS[f]}
              </button>
            ))}
          </div>
          <span className="ib-toolbar-sep" />
        </>
      )}
      {MARKS.map((m) => (
        <button
          key={m.mark}
          type="button"
          title={m.title}
          aria-label={m.title}
          aria-pressed={tt.isActive(m.mark)}
          data-testid={`fmt-${m.mark}`}
          className={cx('ib-fmt', `ib-fmt-${m.mark}`, tt.isActive(m.mark) && 'is-active')}
          onPointerDown={keepFocus}
          onClick={() => m.run(tt)}
        >
          {m.glyph}
        </button>
      ))}
      <span className="ib-toolbar-sep" />
      <div className="ib-size" role="group" aria-label="Font size">
        <button type="button" aria-label="Smaller (⌘⇧,)" onPointerDown={keepFocus} onClick={() => stepFontPx(tt, -1)}>
          <Icon name="minus" size={13} />
        </button>
        <input
          aria-label="Size in pixels"
          data-testid="fmt-size"
          inputMode="numeric"
          value={sizeText}
          onFocus={() => setSizeFocused(true)}
          onChange={(e) => setSizeText(e.target.value.replace(/\D/g, ''))}
          onBlur={commitSize}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Enter') {
              e.preventDefault()
              commitSize()
            }
            if (e.key === 'Escape') {
              setSizeFocused(false)
              tt.commands.focus()
            }
          }}
        />
        <button type="button" aria-label="Bigger (⌘⇧.)" onPointerDown={keepFocus} onClick={() => stepFontPx(tt, 1)}>
          <Icon name="plus" size={13} />
        </button>
      </div>
      <span className="ib-toolbar-sep" />
      <ColorSwatches
        value={activeHighlight ? `hl-${activeHighlight}` : null}
        colors={HIGHLIGHT_SWATCHES}
        showKeys={false}
        label="Highlight"
        onChange={(id) => {
          const value = highlightVar(id.slice(3))
          if (value === highlight) tt.chain().focus().unsetHighlight().run()
          else tt.chain().focus().setHighlight({ color: value }).run()
        }}
      />
      <span className="ib-toolbar-sep" />
      <button
        type="button"
        className={cx('ib-fmt', tt.isActive('bulletList') && 'is-active')}
        title="Bullets (⌘⇧8)"
        aria-label="Bullets"
        aria-pressed={tt.isActive('bulletList')}
        onPointerDown={keepFocus}
        onClick={() => tt.chain().focus().toggleBulletList().run()}
      >
        <Icon name="list" size={17} />
      </button>
      <span className="ib-toolbar-sep" />
      <ColorSwatches
        value={activeInk}
        colors={INK_SWATCHES}
        showKeys={false}
        label="Text color"
        onChange={(id) =>
          id === 'black' ? tt.chain().focus().unsetColor().run() : tt.chain().focus().setColor(inkVar(id)).run()
        }
      />
    </div>
  )
}
