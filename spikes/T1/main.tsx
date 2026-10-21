import type React from 'react'

// Spike instrumentation: keep console warnings/errors and CSP violations for the Tauri self-report.
const logged: string[] = ((window as any).__spikeLog = [])
for (const level of ['error', 'warn', 'log', 'info'] as const) {
  const orig = console[level].bind(console)
  console[level] = (...args: unknown[]) => {
    logged.push(`${level}: ${args.map((a) => (a instanceof Error ? a.message : typeof a === 'string' ? a : JSON.stringify(a))).join(' ').slice(0, 400)}`)
    orig(...args)
  }
}
document.addEventListener('securitypolicyviolation', (e) => logged.push(`csp: ${e.violatedDirective} ${e.blockedURI}`))
window.addEventListener('error', (e) => logged.push(`onerror: ${e.message}`))
const boot = (what: string) =>
  (window as any).__TAURI_INTERNALS__?.invoke('spike_report', { report: JSON.stringify({ boot: what, log: logged.slice(-20) }) })
boot('main')
setTimeout(() => boot('t+3s'), 3000)
import { createRoot } from 'react-dom/client'
import 'tldraw/tldraw.css'
import { SpikeS1S2 } from './spikes/S1S2'
import { SpikeS3 } from './spikes/S3'
import { SpikeS4 } from './spikes/S4'
import { SpikeLicense } from './spikes/License'
import { SpikeF2 } from './spikes/F2'

const spike = new URLSearchParams(location.search).get('spike') ?? import.meta.env.VITE_SPIKE ?? 's1'
const pages: Record<string, () => React.JSX.Element> = {
  s1: SpikeS1S2,
  s2: SpikeS1S2,
  s3: SpikeS3,
  s4: SpikeS4,
  t1: SpikeLicense,
  f2: SpikeF2,
}
const Page = pages[spike] ?? SpikeS1S2
createRoot(document.getElementById('root')!).render(<Page />)
