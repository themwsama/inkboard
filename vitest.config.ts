import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['src/test/setup.ts'],
    pool: 'threads',
    // The fast tier runs Rust and Chromium beside Vitest; keep PDF fixture tests below their timeout.
    maxWorkers: 8,
    css: false,
    // 09: 80 %+ line coverage of the UI logic modules; components are covered by E2E.
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary'],
      include: [
        'src/features/**/*.ts',
        'src/canvas/{keymap,externalMerge,persistence,resizePolicy,templates}.ts',
        'src/richtext/{docsInputRules,docsKeymap,fontSize,links}.ts',
        'src/shapes/sheet/{chainDoc,geometry,types}.ts',
        'src/files/docx/*.ts',
        'src/files/wordActions.ts',
        'src/ipc/fake/**/*.ts',
        'src/chat/{chatModel,chatStore,copy,markdown}.ts',
        'src/mcp/{diagramLayout,handlers,sheets}.ts',
        'src/importVideo/{importStore,youtubeUrl}.ts',
        'src/search/{canvasSearch,searchStore,text}.ts',
      ],
      thresholds: { lines: 80 },
    },
  },
})
