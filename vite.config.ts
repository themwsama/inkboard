import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  // tldraw fetch()es its self-hosted assets, and the CSP's connect-src does not allow data: URLs (T1).
  build: { assetsInlineLimit: 0, target: 'safari16' },
  // The dev pre-bundler cannot follow the `?url` imports in @tldraw/assets/imports.vite (T1).
  optimizeDeps: { exclude: ['@tldraw/assets'] },
  server: { port: 1420, strictPort: true },
  preview: { port: 1421, strictPort: true },
  envPrefix: ['VITE_'],
})
