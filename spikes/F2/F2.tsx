import { getAssetUrlsByImport } from '@tldraw/assets/imports.vite'
import { useEffect } from 'react'
import { AssetRecordType, Tldraw, createShapeId, type Editor, type TLAssetStore } from 'tldraw'

// tldraw's T.srcUrl accepts only http:, https:, data: and asset: (S4), so linked images are stored
// as asset://link/<linkId> and resolved to the core's inklink:// scheme here.
const LINK_PREFIX = 'asset://link/'

/** Inkboard's asset store: asset://link/<id> sources map to the core's async URI scheme. */
const inkAssetStore: TLAssetStore = {
  async upload() {
    throw new Error('uploads go through link_add / asset_save, not tldraw')
  },
  resolve(asset) {
    const src = asset.props.src
    if (!src) return null
    if (src.startsWith(LINK_PREFIX)) {
      // WKWebView serves custom schemes as <scheme>://localhost/<path> on macOS.
      return `inklink://localhost/${encodeURIComponent(src.slice(LINK_PREFIX.length))}`
    }
    return src
  },
}

function onMount(editor: Editor) {
  const assetId = AssetRecordType.createId('lnk1')
  editor.createAssets([
    { id: assetId, typeName: 'asset', type: 'image', meta: {}, props: { name: 'photo.png', src: 'asset://link/lnk_test1', w: 320, h: 200, mimeType: 'image/png', isAnimated: false } },
  ])
  editor.createShape({ id: createShapeId('img'), type: 'image', x: 100, y: 100, props: { assetId, w: 320, h: 200 } })
  ;(window as any).editor = editor
}

async function report() {
  const img = document.querySelector('.tl-image') as HTMLImageElement | null
  const imgEl = img ?? (document.querySelector('img') as HTMLImageElement | null)
  const r = {
    spike: 'f2',
    href: location.href,
    found: Boolean(imgEl),
    src: imgEl?.currentSrc || imgEl?.src || null,
    complete: imgEl?.complete ?? false,
    naturalWidth: imgEl?.naturalWidth ?? 0,
    naturalHeight: imgEl?.naturalHeight ?? 0,
    log: (window as any).__spikeLog,
    final: true,
    csp: document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content') ?? null,
  }
  const tauri = (window as any).__TAURI_INTERNALS__
  if (tauri) await tauri.invoke('spike_report', { report: JSON.stringify(r) })
  ;(window as any).spikeReport = r
}

// Self-hosted fonts, icons and translations: the app CSP blocks cdn.tldraw.com (T1).
const assetUrls = getAssetUrlsByImport()

export function SpikeF2() {
  useEffect(() => {
    const t = setTimeout(report, 3000)
    return () => clearTimeout(t)
  }, [])
  return (
    <div style={{ position: 'fixed', inset: 0 }}>
      <Tldraw assetUrls={assetUrls} assets={inkAssetStore} onMount={onMount} />
    </div>
  )
}
