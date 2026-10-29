// ⌘F: find on the current tab. Enter and ⇧Enter step through the matches, Esc closes.
import { useEffect, useMemo, useRef } from 'react'
import type { TLShapeId } from 'tldraw'
import { useEditor, useValue } from 'tldraw'
import { IconButton } from '../ui/Button'
import { Icon } from '../ui/Icon'
import { findInEditor, revealShape } from './canvasSearch'
import { useSearch } from './searchStore'
import './search.css'

export function FindBar() {
  const editor = useEditor()
  const { findOpen, findQuery, findIndex } = useSearch()
  const input = useRef<HTMLInputElement>(null)
  // A string key keeps the list the same between edits that do not change the matches.
  const key = useValue('find matches', () => (findOpen ? findInEditor(editor, findQuery).join('\n') : ''), [
    editor,
    findOpen,
    findQuery,
  ])
  const found = useMemo(() => (key ? (key.split('\n') as TLShapeId[]) : []), [key])
  const index = Math.min(findIndex, Math.max(0, found.length - 1))
  const current = found[index]

  useEffect(() => {
    if (findOpen) input.current?.select()
  }, [findOpen])
  useEffect(() => {
    if (!findOpen) return
    editor.setHintingShapes(found)
    return () => void editor.setHintingShapes([])
  }, [editor, findOpen, found])
  useEffect(() => {
    // Only a move to another match moves the view; edits to the matched text do not.
    if (findOpen && current) revealShape(editor, current)
  }, [editor, findOpen, current])

  if (!findOpen) return null
  const step = (by: number) => useSearch.getState().step(by, found.length)
  const label = !findQuery.trim() ? '' : found.length ? `${index + 1} of ${found.length}` : 'No matches'
  return (
    <div className="ib-findbar" role="search" data-testid="find-bar" onPointerDown={(e) => e.stopPropagation()}>
      <label className="ib-search">
        <Icon name="search" size={15} />
        <input
          ref={input}
          aria-label="Find on this tab"
          placeholder="Find on this tab"
          value={findQuery}
          onChange={(e) => useSearch.getState().setFindQuery(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Enter') step(e.shiftKey ? -1 : 1)
            if (e.key === 'Escape') {
              e.preventDefault()
              useSearch.getState().closeFind()
            }
          }}
        />
      </label>
      <span className="ib-findbar-count" aria-live="polite" data-testid="find-count">
        {label}
      </span>
      <IconButton
        icon="chevron"
        label="Previous match (⇧Enter)"
        size={16}
        className="ib-find-prev"
        disabled={!found.length}
        onClick={() => step(-1)}
      />
      <IconButton
        icon="chevron"
        label="Next match (Enter)"
        size={16}
        className="ib-find-next"
        disabled={!found.length}
        onClick={() => step(1)}
      />
      <IconButton icon="close" label="Close find (Esc)" size={16} onClick={() => useSearch.getState().closeFind()} />
    </div>
  )
}
