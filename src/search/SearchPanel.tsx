// ⌘⇧F: find in the whole inkboard through the core's index. A hit opens its tab and selects its item.
import { useEffect, useRef, useState } from 'react'
import type { TLShapeId } from 'tldraw'
import { errorMessage, logError } from '../ipc/errors'
import type { SearchHit } from '../ipc/types'
import { tabEditor } from '../mcp/mutate'
import { useUi } from '../state/uiStore'
import { useWorkspace } from '../state/workspaceStore'
import { Dialog } from '../ui/Dialog'
import { Icon } from '../ui/Icon'
import { cx } from '../ui/cx'
import { revealShape } from './canvasSearch'
import { useSearch } from './searchStore'
import { snippetParts } from './text'
import './search.css'

const KIND_LABEL: Record<SearchHit['kind'], string> = {
  shape: 'On the board',
  document: 'In a linked file',
  tab: 'Tab',
  video: 'Video transcript',
}
const DEBOUNCE_MS = 120

export async function openHit(hit: SearchHit) {
  useSearch.getState().closePanel()
  if (!hit.tabId) return
  try {
    const editor = await tabEditor(hit.tabId)
    if (hit.shapeId && editor.getShape(hit.shapeId as TLShapeId)) revealShape(editor, hit.shapeId as TLShapeId)
  } catch (e) {
    logError('open a search hit', e)
    useUi.getState().toast(errorMessage(e), 'close')
  }
}

export function SearchPanel() {
  const workspaceId = useWorkspace((s) => s.manifest?.id)
  const tabs = useWorkspace((s) => s.manifest?.tabs ?? [])
  const { panelQuery, hits, hitsFor, error } = useSearch()
  const [active, setActive] = useState(0)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  // The last query and hits belong to the inkboard they were made in.
  useEffect(() => {
    if (workspaceId) useSearch.getState().syncWorkspace(workspaceId)
  }, [workspaceId])

  const change = (query: string) => {
    useSearch.setState({ panelQuery: query, forWorkspace: workspaceId ?? null })
    setActive(0)
    clearTimeout(timer.current)
    if (workspaceId)
      timer.current = setTimeout(() => void useSearch.getState().setPanelQuery(workspaceId, query), DEBOUNCE_MS)
  }
  const tabTitle = (id: string | null) => tabs.find((t) => t.id === id)?.title
  const shown = hitsFor === panelQuery ? hits : []
  return (
    <Dialog
      title="Find in Inkboard"
      width={520}
      onClose={() => useSearch.getState().closePanel()}
      testId="search-panel"
    >
      <label className="ib-search ib-search-lg">
        <Icon name="search" size={16} />
        <input
          aria-label="Find in Inkboard"
          placeholder="Search notes, files and videos"
          value={panelQuery}
          onChange={(e) => change(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              const by = e.key === 'ArrowDown' ? 1 : -1
              setActive((i) => Math.min(Math.max(0, i + by), Math.max(0, shown.length - 1)))
            }
            if (e.key === 'Enter' && shown[active]) void openHit(shown[active])
          }}
        />
      </label>
      {error && (
        <div className="ib-field-error" role="alert">
          {error}
        </div>
      )}
      {panelQuery.trim() && hitsFor === panelQuery && !error && (
        <div className="ib-results-count" aria-live="polite">
          {shown.length ? `${shown.length} ${shown.length === 1 ? 'result' : 'results'}` : 'No results'}
        </div>
      )}
      <ul className="ib-results" aria-label="Results">
        {shown.map((hit, i) => (
          <li key={`${hit.kind}/${hit.path}/${hit.shapeId ?? ''}`}>
            <button
              type="button"
              className={cx('ib-result', i === active && 'is-active')}
              disabled={!hit.tabId}
              onMouseEnter={() => setActive(i)}
              onClick={() => void openHit(hit)}
            >
              <span className="ib-result-head">
                <span className="ib-result-title">{tabTitle(hit.tabId) ?? hit.title}</span>
                <span className="ib-result-kind">{hit.kind === 'document' ? hit.title : KIND_LABEL[hit.kind]}</span>
              </span>
              <span className="ib-result-snippet">
                {snippetParts(hit.snippet).map((part, j) => (part.mark ? <mark key={j}>{part.text}</mark> : part.text))}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  )
}
