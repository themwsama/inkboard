import { getAssetUrlsByImport } from '@tldraw/assets/imports.vite'
import { useEffect, useState } from 'react'
import { Tldraw, createShapeId, toRichText, type Editor } from 'tldraw'

const LICENSE_KEY: string | undefined = import.meta.env.VITE_TLDRAW_LICENSE_KEY || undefined

type Report = Record<string, unknown>

async function sendReport(report: Report) {
  const tauri = (window as any).__TAURI_INTERNALS__
  if (tauri) await tauri.invoke('spike_report', { report: JSON.stringify(report) })
  ;(window as any).spikeReport = report
}

function snapshot(editor: Editor | null, t: number): Report {
  const q = (s: string) => document.querySelector(`[data-testid="${s}"]`)
  return {
    t,
    href: location.href,
    keyProvided: Boolean(LICENSE_KEY),
    licenseState: (editor as any)?.licenseManager?.state?.get?.() ?? null,
    canvasMounted: Boolean(document.querySelector('.tl-canvas')),
    watermarkUnlicensed: Boolean(q('tl-watermark-unlicensed')),
    watermarkLicensed: Boolean(q('tl-watermark-licensed')),
    licenseGate: Boolean(q('tl-license-expired')),
    shapeCount: editor ? editor.getCurrentPageShapeIds().size : null,
  }
}

// Self-hosted fonts, icons and translations: the app CSP blocks cdn.tldraw.com (T1).
const assetUrls = getAssetUrlsByImport()

export function SpikeLicense() {
  const [editor, setEditor] = useState<Editor | null>(null)
  useEffect(() => {
    const reports: Report[] = []
    const timers = [500, 2000, 4500, 6000, 9000].map((t) =>
      setTimeout(() => {
        if (editor && t === 2000) {
          editor.createShape({ id: createShapeId(), type: 'geo', x: 200, y: 200, props: { richText: toRichText('edit ok') } })
        }
        reports.push(snapshot(editor, t))
        if (t === 9000) sendReport({ spike: 't1', reports, log: (window as any).__spikeLog, final: true })
      }, t),
    )
    return () => timers.forEach(clearTimeout)
  }, [editor])
  return (
    <div style={{ position: 'fixed', inset: 0 }}>
      <Tldraw assetUrls={assetUrls} licenseKey={LICENSE_KEY} onMount={(e) => setEditor(e)} />
    </div>
  )
}
