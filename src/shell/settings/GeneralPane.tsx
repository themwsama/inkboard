import { useEffect, useState } from 'react'
import { flushAll, disposeAllBoards } from '../../canvas/storeCache'
import { AgentPicker } from '../../chat/ChatParts'
import { DEFAULT_FEATURES, effectiveFeatures, FEATURE_PARENT } from '../../features/flags'
import { core } from '../../ipc/commands'
import { errorMessage, logError } from '../../ipc/errors'
import { FEATURES, type Feature, type Settings } from '../../ipc/types'
import { useSettings } from '../../state/settingsStore'
import { useUi } from '../../state/uiStore'
import { useWorkspace } from '../../state/workspaceStore'
import { Button } from '../../ui/Button'
import { Toggle } from '../../ui/Toggle'

const FEATURE_LABELS: Record<Feature, string> = {
  chat: 'Chat with agents',
  mcpCanvasTools: 'Agents draw on the canvas',
  youtubeImport: 'YouTube import',
  whisperFallback: 'Speech-to-text fallback',
  fileImport: 'File import',
  search: 'Search',
  export: 'Export',
}
const RESTART_HINT = 'Restart Inkboard to apply'

/** Applies a new notes folder, then shows its inkboards. */
export async function changeRoot(rootFolder: string) {
  await flushAll()
  const view = await useSettings.getState().update({ rootFolder })
  if (!view.rootOk) return view
  // Whatever was open belongs to the old folder: save it, drop it, and show the new folder's list.
  await disposeAllBoards()
  const ws = useWorkspace.getState()
  ws.close()
  await ws.refreshList()
  const first = useWorkspace.getState().workspaces[0]
  if (first) await ws.open(first.id)
  return view
}

export function GeneralPane() {
  const view = useSettings((s) => s.view)
  const session = useSettings((s) => s.features)
  const [root, setRoot] = useState(view?.rootFolder ?? '')
  const [rootError, setRootError] = useState<string | null>(null)
  useEffect(() => setRoot(view?.rootFolder ?? ''), [view?.rootFolder])
  if (!view) return null

  const update = (patch: Partial<Settings>) =>
    useSettings
      .getState()
      .update(patch)
      .catch((e) => {
        logError('update settings', e)
        useUi.getState().toast(errorMessage(e), 'close')
      })

  const commitRoot = async (path: string) => {
    if (!path.trim() || path === view.rootFolder) return setRoot(view.rootFolder)
    try {
      const next = await changeRoot(path.trim())
      setRootError(next.rootOk ? null : "Inkboard can't write to that folder")
    } catch (e) {
      setRootError(errorMessage(e))
    }
  }
  const choose = async () => {
    const picked = await core.pickFolder(view.rootFolder)
    if (picked) await commitRoot(picked)
  }

  const nextLaunch = effectiveFeatures(DEFAULT_FEATURES, view.features)
  const requested = (f: Feature) => view.features[f] ?? DEFAULT_FEATURES[f]

  return (
    <>
      <div className="ib-setting-label">Notes folder</div>
      <div className="ib-folder">
        <input
          aria-label="Notes folder"
          value={root}
          onChange={(e) => setRoot(e.target.value)}
          onBlur={() => commitRoot(root)}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Enter') void commitRoot(root)
          }}
        />
        <Button size="sm" onClick={choose}>
          Choose…
        </Button>
      </div>
      {rootError && <div className="ib-field-error">{rootError}</div>}
      <Toggle
        checked={view.openLastWorkspace}
        label="Open last inkboard on launch"
        onChange={(openLastWorkspace) => update({ openLastWorkspace })}
      />
      {session.chat && (
        <>
          <div className="ib-setting-label">Default agent</div>
          <AgentPicker value={view.defaultAgent} onChange={(defaultAgent) => update({ defaultAgent })} />
          <Toggle
            checked={view.allowAgentShell}
            label="Allow agents to run shell commands"
            hint="Off by default"
            onChange={(allowAgentShell) => update({ allowAgentShell })}
          />
        </>
      )}
      <div className="ib-setting-label">Features</div>
      {FEATURES.map((f) => {
        const parent = FEATURE_PARENT[f]
        return (
          <Toggle
            key={f}
            checked={requested(f)}
            label={FEATURE_LABELS[f]}
            hint={nextLaunch[f] !== session[f] ? RESTART_HINT : undefined}
            disabled={parent ? !requested(parent) : false}
            testId={`feature-${f}`}
            onChange={(on) => update({ features: { ...view.features, [f]: on } })}
          />
        )
      })}
    </>
  )
}
