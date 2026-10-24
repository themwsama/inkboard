import { useEffect, useLayoutEffect, useState, type CSSProperties } from 'react'
import { DEFAULT_KEYMAP } from '../canvas/keymap'
import { logError } from '../ipc/errors'
import { useSettings } from '../state/settingsStore'
import { useUi } from '../state/uiStore'
import { tourSteps } from './steps'
import './tour.css'

interface Rect {
  x: number
  y: number
  w: number
  h: number
}

const BUBBLE_W = 300
/** Room needed below a target to place the bubble there. */
const BUBBLE_ROOM = 200
const BUBBLE_MAX_H = 220
const GAP = 12

function targetRect(selector: string): Rect | null {
  const el = document.querySelector(selector)
  if (!el) return null
  const r = el.getBoundingClientRect()
  // A sheet can be taller than the window; mark only its visible part.
  const top = Math.max(r.top, 0)
  const bottom = Math.min(r.bottom, window.innerHeight)
  return { x: r.left, y: top, w: r.width, h: Math.max(0, bottom - top) }
}

const sameRect = (a: Rect | null, b: Rect | null) =>
  a === b || (!!a && !!b && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h)

/** Below the target when there is room, else beside it on the right; always on screen. */
function bubblePosition(rect: Rect | null): CSSProperties {
  if (!rect) return { left: '50%', top: '50%', translate: '-50% -50%' }
  const clampX = (x: number) => Math.max(GAP, Math.min(x, window.innerWidth - BUBBLE_W - GAP))
  if (rect.y + rect.h + BUBBLE_ROOM < window.innerHeight) {
    return { left: clampX(rect.x + rect.w / 2 - BUBBLE_W / 2), top: rect.y + rect.h + GAP }
  }
  if (rect.x + rect.w + BUBBLE_W + GAP < window.innerWidth) {
    return { left: rect.x + rect.w + GAP, top: Math.max(GAP, Math.min(rect.y, window.innerHeight - BUBBLE_MAX_H)) }
  }
  return { left: clampX(rect.x), bottom: window.innerHeight - rect.y + GAP }
}

export function Tour() {
  const keymap = useSettings((s) => s.view?.keymap ?? DEFAULT_KEYMAP)
  const chat = useSettings((s) => s.features.chat)
  const steps = tourSteps(keymap, chat)
  const [index, setIndex] = useState(0)
  const [rect, setRect] = useState<Rect | null>(null)
  const step = steps[index]

  // Targets mount late (the canvas loads after the shell) and move (camera, sidebar), so follow them.
  useLayoutEffect(() => {
    let frame = 0
    const measure = () => {
      const next = targetRect(step.target)
      setRect((prev) => (sameRect(prev, next) ? prev : next))
      frame = requestAnimationFrame(measure)
    }
    measure()
    return () => cancelAnimationFrame(frame)
  }, [step.target])

  const finish = () => {
    useUi.getState().setTourOpen(false)
    if (!useSettings.getState().view?.tourSeen) {
      useSettings
        .getState()
        .update({ tourSeen: true })
        .catch((e) => logError('remember the tour', e))
    }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        finish()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })

  const last = index === steps.length - 1
  return (
    <div className="ib-tour" data-testid="tour">
      {rect && (
        <div
          className="ib-tour-spot"
          key={step.id}
          style={{ left: rect.x - 4, top: rect.y - 4, width: rect.w + 8, height: rect.h + 8 }}
        />
      )}
      <div
        className="ib-tour-bubble"
        role="dialog"
        aria-label={step.title}
        aria-describedby="ib-tour-body"
        key={`b-${step.id}`}
        style={{ ...bubblePosition(rect), width: BUBBLE_W }}
      >
        <div className="ib-tour-count">
          {index + 1} of {steps.length}
        </div>
        <div className="ib-tour-title">{step.title}</div>
        <p className="ib-tour-body" id="ib-tour-body">
          {step.body}
        </p>
        <div className="ib-tour-foot">
          <button type="button" className="ib-tour-btn ib-tour-skip" data-testid="tour-skip" onClick={finish}>
            Skip tour
          </button>
          <span className="ib-tour-nav">
            {index > 0 && (
              <button type="button" className="ib-tour-btn" onClick={() => setIndex(index - 1)}>
                Back
              </button>
            )}
            <button
              type="button"
              className="ib-tour-btn is-primary"
              data-testid="tour-next"
              autoFocus
              onClick={() => (last ? finish() : setIndex(index + 1))}
            >
              {last ? 'Done' : 'Next'}
            </button>
          </span>
        </div>
      </div>
    </div>
  )
}
