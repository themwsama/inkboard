// The fast tier (`pnpm test`, 09 §5.4): the UI checks, the Rust suite and E2E start together, then the perf smoke
// runs last and alone so nothing skews its measurements. The Rust test with a time budget (`perf_links`) is part of
// it. A run past the 8 min hard cap fails.
import { spawn } from 'node:child_process'

const TARGET_MS = 5 * 60 * 1000
const HARD_CAP_MS = 8 * 60 * 1000
const ROOT = new URL('..', import.meta.url).pathname

/** Each suite is a list of commands run one after another; suites in one phase run side by side. */
const PHASES = [
  {
    ui: [
      ['pnpm', 'exec', 'eslint', '.', '--max-warnings', '0'],
      ['node', 'scripts/check-css-literals.mjs'],
      ['pnpm', 'exec', 'prettier', '--check', '.'],
      ['pnpm', 'exec', 'tsc', '--noEmit', '-p', 'tsconfig.json'],
      ['pnpm', 'exec', 'vitest', 'run', '--coverage'],
    ],
    rust: [['cargo', 'nextest', 'run', '--manifest-path', 'src-tauri/Cargo.toml', '-E', 'not binary(=perf_links)']],
    e2e: [['pnpm', 'exec', 'playwright', 'test', '--project=chromium', '--project=flags-*']],
  },
  {
    perf: [
      ['cargo', 'nextest', 'run', '--manifest-path', 'src-tauri/Cargo.toml', '-E', 'binary(=perf_links)'],
      ['pnpm', 'exec', 'playwright', 'test', '--project=perf'],
    ],
  },
]

const started = Date.now()
const seconds = (ms) => `${(ms / 1000).toFixed(0)} s`
const children = new Set()

function run(label, [cmd, ...args]) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, PERF_ONLY: '1', FORCE_COLOR: '0' } })
    children.add(child)
    const prefix = (chunk) =>
      chunk
        .toString()
        .split('\n')
        .filter((line) => line.trim())
        .map((line) => `[${label}] ${line}\n`)
        .join('')
    child.stdout.on('data', (d) => process.stdout.write(prefix(d)))
    child.stderr.on('data', (d) => process.stderr.write(prefix(d)))
    child.on('error', (e) => {
      process.stderr.write(`[${label}] could not start ${cmd}: ${e.message}\n`)
      resolve(1)
    })
    child.on('close', (code) => {
      children.delete(child)
      resolve(code ?? 1)
    })
  })
}

async function suite(label, commands) {
  const start = Date.now()
  for (const command of commands) {
    const code = await run(label, command)
    if (code !== 0) return { label, ok: false, ms: Date.now() - start, failed: command.join(' ') }
  }
  return { label, ok: true, ms: Date.now() - start }
}

const cap = setTimeout(() => {
  console.error(`\nFast tier passed the ${seconds(HARD_CAP_MS)} hard cap; split the slow tests or move them to soak.`)
  for (const child of children) child.kill('SIGTERM')
  process.exit(1)
}, HARD_CAP_MS)

const results = []
for (const phase of PHASES) {
  results.push(...(await Promise.all(Object.entries(phase).map(([label, commands]) => suite(label, commands)))))
  if (results.some((r) => !r.ok)) break
}
clearTimeout(cap)

const total = Date.now() - started
console.log('\nFast tier')
for (const r of results)
  console.log(`  ${r.ok ? 'pass' : 'FAIL'}  ${r.label.padEnd(5)} ${seconds(r.ms)}${r.ok ? '' : `  (${r.failed})`}`)
console.log(`  total ${seconds(total)} (target ${seconds(TARGET_MS)}, cap ${seconds(HARD_CAP_MS)})`)
if (total > TARGET_MS) console.log('  Over the 5 min target: look for tests to speed up or move to soak.')
process.exit(results.every((r) => r.ok) ? 0 : 1)
