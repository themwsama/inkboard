import { cleanUpUnusedFiles } from '../../files/cleanupUnused'
import { errorMessage, logError } from '../../ipc/errors'
import { BOARD_BACKGROUNDS, BOARD_PATTERNS, type BoardBackground, type BoardPattern } from '../../ipc/types'
import { useSettings } from '../../state/settingsStore'
import { useUi } from '../../state/uiStore'
import { useWorkspace } from '../../state/workspaceStore'
import { cx } from '../../ui/cx'
import { Button } from '../../ui/Button'
import { Icon } from '../../ui/Icon'

const BACKGROUND_LABELS: Record<BoardBackground, string> = {
  'bg-1': 'Paper',
  'bg-2': 'Mist',
  'bg-3': 'Sage',
  'bg-4': 'Blush',
  'bg-5': 'Butter',
}
const PATTERN_LABELS: Record<BoardPattern, string> = { dots: 'Dots', grid: 'Grid', plain: 'Plain' }

/** Background and pattern for every tab of this inkboard, stored in workspace.json. */
export function BoardPane() {
  const board = useWorkspace((s) => s.manifest?.board)
  if (!board)
    return (
      <>
        <p className="ib-settings-hint">Open an inkboard to change its board.</p>
        <CleanupButton />
      </>
    )
  const set = (patch: Partial<typeof board>) =>
    useWorkspace
      .getState()
      .setBoard({ ...board, ...patch })
      .catch((e) => {
        logError('update board', e)
        useUi.getState().toast(errorMessage(e), 'close')
      })

  return (
    <div className="ib-boardpick">
      <div className="ib-setting-label">Background</div>
      <div className="ib-presets" role="radiogroup" aria-label="Background">
        {BOARD_BACKGROUNDS.map((b) => (
          <button
            key={b}
            type="button"
            role="radio"
            aria-checked={board.background === b}
            aria-label={BACKGROUND_LABELS[b]}
            title={BACKGROUND_LABELS[b]}
            data-testid={`preset-${b}`}
            className={cx('ib-preset', board.background === b && 'is-active')}
            style={{ background: `var(--${b})` }}
            onClick={() => set({ background: b })}
          >
            {board.background === b && <Icon name="check" size={14} />}
          </button>
        ))}
      </div>
      <div className="ib-setting-label">Pattern</div>
      <div className="ib-patterns" role="radiogroup" aria-label="Pattern">
        {BOARD_PATTERNS.map((p) => (
          <button
            key={p}
            type="button"
            role="radio"
            aria-checked={board.pattern === p}
            data-testid={`pattern-${p}`}
            className={cx('ib-pattern', board.pattern === p && 'is-active')}
            onClick={() => set({ pattern: p })}
          >
            <span
              className={cx('ib-board', `ib-board-${p}`, 'ib-pattern-swatch')}
              style={{ '--ib-board': `var(--${board.background})` } as React.CSSProperties}
            />
            <span>{PATTERN_LABELS[p]}</span>
          </button>
        ))}
      </div>
      <CleanupButton />
    </div>
  )
}

/** Moves unused generated files to the Trash and forgets links no item uses (07 §8). */
function CleanupButton() {
  const workspaceId = useWorkspace((s) => s.manifest?.id)
  const fileImport = useSettings((s) => s.features.fileImport)
  return (
    <>
      <div className="ib-setting-label">Files</div>
      <div>
        <Button
          disabled={!workspaceId || !fileImport}
          data-testid="cleanup-unused"
          onClick={() => workspaceId && void cleanUpUnusedFiles(workspaceId)}
        >
          Clean up unused files…
        </Button>
      </div>
    </>
  )
}
