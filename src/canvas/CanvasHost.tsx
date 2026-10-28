// Mounts tldraw for one tab (04 §1) with the store from the cache.
import { getAssetUrlsByImport } from '@tldraw/assets/imports.vite'
import { useEffect, useMemo, useState } from 'react'
import { Tldraw, type Editor, type TLComponents, type TLTextOptions } from 'tldraw'
import { ZOOM_STEPS } from '../app/constants'
import { errorCode, errorMessage, logError } from '../ipc/errors'
import type { Keymap, TabMeta } from '../ipc/types'
import { ENABLED_INPUT_RULES } from '../richtext/docsInputRules'
import { inkboardExtensions } from '../richtext/extensions'
import { FormatBar } from '../richtext/FormatBar'
import { LinkDialog } from '../richtext/LinkDialog'
import { SHAPE_UTILS, TOOLS } from '../shapes'
import { registerChainSideEffects } from '../shapes/sheet/chain'
import { showFirstSheet } from './actions'
import { setActiveEditor } from './activeEditor'
import { BoardBackground } from './BoardBackground'
import { CanvasContextMenu } from './CanvasContextMenu'
import { CorruptTab } from './CorruptTab'
import { buildOverrides } from './keymap'
import { buildThemes } from './palette'
import { openBoard, type CachedBoard } from './storeCache'
import { fillTemplate } from './templates'
import { Toolbar } from './Toolbar'
import { ZoomControl } from './ZoomControl'
import { clipboardOptions, registerPasteHandlers } from './clipboard'
import { DropZone } from '../files/DropZone'
import { resolveFiles } from '../files/resolveFiles'
import { FindBar } from '../search/FindBar'
import { reducedMotion } from '../app/motion'
import { useSettings } from '../state/settingsStore'

const LICENSE_KEY = import.meta.env.VITE_TLDRAW_LICENSE_KEY as string | undefined
const ASSET_URLS = getAssetUrlsByImport()
const COMPONENTS: TLComponents = { Background: BoardBackground, Grid: null, ContextMenu: null }
const TEXT_OPTIONS: TLTextOptions = {
  tipTapConfig: {
    extensions: inkboardExtensions,
    enableInputRules: ENABLED_INPUT_RULES,
    enableCoreExtensions: { textDirection: false },
  },
}
const CAMERA_OPTIONS = { zoomSteps: ZOOM_STEPS, wheelBehavior: 'pan' as const }

type LoadState =
  | { status: 'loading' }
  | { status: 'ready'; board: CachedBoard }
  | { status: 'corrupt' }
  | { status: 'error'; message: string }

interface CanvasHostProps {
  workspaceId: string
  tab: TabMeta
  keymap: Keymap
}

export function CanvasHost({ workspaceId, tab, keymap }: CanvasHostProps) {
  const [state, setState] = useState<LoadState>({ status: 'loading' })
  const overrides = useMemo(() => buildOverrides(keymap), [keymap])
  const themes = useMemo(() => buildThemes(), [])
  const options = useMemo(() => clipboardOptions(workspaceId), [workspaceId])
  const searchOn = useSettings((s) => s.features.search)

  useEffect(() => {
    let live = true
    setState({ status: 'loading' })
    openBoard(workspaceId, tab.id).then(
      (board) => {
        if (!live) return
        setState({ status: 'ready', board })
        void resolveFiles(workspaceId, [board.store])
      },
      (e) => {
        if (!live) return
        if (errorCode(e) === 'corrupt') return setState({ status: 'corrupt' })
        logError(`open tab ${tab.id}`, e)
        setState({ status: 'error', message: errorMessage(e) })
      },
    )
    return () => {
      live = false
    }
  }, [workspaceId, tab.id])

  if (state.status === 'corrupt') {
    return (
      <CorruptTab
        workspaceId={workspaceId}
        tabId={tab.id}
        onRestored={(board) => setState({ status: 'ready', board })}
      />
    )
  }
  if (state.status === 'error') {
    return (
      <div className="ib-canvas" data-testid="canvas-error">
        <div className="ib-canvas-message">
          <p className="ib-dialog-text">{state.message}</p>
        </div>
      </div>
    )
  }
  if (state.status === 'loading') return <div className="ib-canvas" data-testid="canvas-loading" />

  const { board } = state
  const onMount = (editor: Editor) => {
    // Reduce motion turns off tldraw's own camera and shape animations too.
    editor.user.updateUserPreferences({
      isSnapMode: true,
      colorScheme: 'light',
      animationSpeed: reducedMotion() ? 0 : 1,
    })
    const offChain = registerChainSideEffects(editor)
    registerPasteHandlers(editor)
    if (board.template) {
      fillTemplate(editor, board.template, keymap)
      board.template = null
    }
    if (board.camera) editor.setCamera(board.camera.point, { immediate: true })
    else showFirstSheet(editor)
    setActiveEditor(editor)
    return () => {
      const c = editor.getCamera()
      board.camera = { point: { x: c.x, y: c.y, z: c.z } }
      offChain()
      setActiveEditor(null)
    }
  }

  return (
    <div className="ib-canvas" data-testid="canvas" data-tab-id={tab.id}>
      <Tldraw
        key={board.key}
        store={board.store}
        licenseKey={LICENSE_KEY}
        assetUrls={ASSET_URLS}
        shapeUtils={SHAPE_UTILS}
        tools={TOOLS}
        overrides={overrides}
        components={COMPONENTS}
        textOptions={TEXT_OPTIONS}
        cameraOptions={CAMERA_OPTIONS}
        themes={themes}
        options={options}
        hideUi
        onMount={onMount}
      >
        <Toolbar keymap={keymap} />
        <ZoomControl />
        <CanvasContextMenu sheetKey={keymap.sheet} />
        <FormatBar />
        <LinkDialog />
        <DropZone workspaceId={workspaceId} />
        {searchOn && <FindBar />}
      </Tldraw>
    </div>
  )
}
