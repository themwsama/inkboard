// Lint for the UI, tests and scripts (09 §5.4 fast tier). Visual literals in CSS are checked by
// scripts/check-css-literals.mjs; the rule below catches color literals in TypeScript.
import js from '@eslint/js'
import reactHooks from 'eslint-plugin-react-hooks'
import globals from 'globals'
import tseslint from 'typescript-eslint'

const COLOR_LITERAL = String.raw`/#[0-9a-fA-F]{3,8}\b|\b(rgba?|hsla?)\(/`

export default tseslint.config(
  {
    ignores: [
      'dist/',
      'dist-e2e/',
      'coverage/',
      'playwright-report/',
      'test-results/',
      'src-tauri/',
      'design-system/',
      'spikes/',
      'node_modules/',
      // Claude Code agent worktrees: each is a full checkout of the repo.
      '.claude/',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      // The classic hook rules. The React Compiler rules in recommended-latest are left off: the app does not
      // use the compiler, and its "reset a draft from props" effects are deliberate.
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
      'no-restricted-syntax': [
        'error',
        {
          selector: `Literal[value=${COLOR_LITERAL}]`,
          message: 'Use a color token from src/app/tokens.css (var(--…)), not a color literal.',
        },
        {
          selector: `TemplateElement[value.raw=${COLOR_LITERAL}]`,
          message: 'Use a color token from src/app/tokens.css (var(--…)), not a color literal.',
        },
      ],
    },
  },
  {
    files: ['**/*.{js,mjs}', 'e2e/**/*.ts', 'perf/**/*.ts', '*.config.ts'],
    languageOptions: { globals: globals.node },
  },
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
)
