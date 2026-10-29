import { defineConfig, devices } from '@playwright/test'
import { FEATURES } from './src/ipc/types'

// E2E_PORT lets parallel checkouts each run their own preview server.
const PORT = Number(process.env.E2E_PORT ?? 1431)
/** The nine flag states of 09 §4.2; names match FLAG_STATES in src/features/flags.ts. */
const FLAG_STATE_NAMES = ['all-on', 'all-off', ...FEATURES.map((f) => `no-${f}`)]
const chrome = { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } }
/** Visual regression is soak-tier only (09 §3), so its projects exist only under `pnpm test:visual`. */
const visualProjects = process.env.VISUAL
  ? (['light', 'dark'] as const).map((colorScheme) => ({
      name: `visual-${colorScheme}`,
      testMatch: 'visual/**/*.spec.ts',
      use: { ...chrome, colorScheme },
    }))
  : []

/**
 * E2E runs the UI in Chromium against the in-memory fake core (09 §3). `chromium` runs every flow
 * with all features on, one project per flag state runs the smoke (09 §4), and `perf` runs alone last.
 */
export default defineConfig({
  testDir: '.',
  // Agent worktrees under .claude/ hold a second copy of the specs and of @playwright/test.
  testIgnore: ['**/node_modules/**', '**/.claude/**'],
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  timeout: 30_000,
  expect: { timeout: 5_000 },
  use: { baseURL: `http://127.0.0.1:${PORT}`, trace: 'retain-on-failure' },
  webServer: {
    command: `pnpm e2e:build && pnpm exec vite preview --outDir dist-e2e --port ${PORT} --strictPort --host 127.0.0.1`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
  projects: [
    { name: 'chromium', testMatch: 'e2e/**/*.spec.ts', grepInvert: /@flags/, use: chrome },
    ...FLAG_STATE_NAMES.map((flagState) => ({
      name: `flags-${flagState}`,
      testMatch: 'e2e/flags.spec.ts',
      grep: /@flags/,
      use: { ...chrome, flagState },
    })),
    // Perf runs last and alone (09 §5.4): it depends on every other project when they run together.
    {
      name: 'perf',
      testMatch: 'perf/**/*.spec.ts',
      fullyParallel: false,
      dependencies: process.env.PERF_ONLY ? [] : ['chromium', ...FLAG_STATE_NAMES.map((s) => `flags-${s}`)],
      use: chrome,
    },
    // Soak tier (09 §5.4): the long scenarios, alone; `pnpm test:soak` sets SOAK.
    ...(process.env.SOAK
      ? [
          { name: 'soak', testMatch: ['perf/soak.spec.ts', 'perf/perf.spec.ts'], fullyParallel: false, use: chrome },
          // E2E in WebKit, the engine of the real app (needs `playwright install webkit`).
          {
            name: 'webkit',
            testMatch: 'e2e/**/*.spec.ts',
            grepInvert: /@flags/,
            use: { ...devices['Desktop Safari'], viewport: { width: 1280, height: 800 } },
          },
        ]
      : []),
    ...visualProjects,
  ],
})
