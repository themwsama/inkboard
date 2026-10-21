import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  // Emit every asset as a file: tldraw fetch()es translations/icons, and CSP connect-src has no data: (T1).
  build: { assetsInlineLimit: 0 },
  // The dev pre-bundler cannot follow @tldraw/assets' `?url` imports (T1, P1).
  optimizeDeps: { exclude: ['@tldraw/assets'] },
  server: { port: 1420, strictPort: true },
})
