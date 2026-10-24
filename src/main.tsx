import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import 'tldraw/tldraw.css'
import './app/tokens.css'
import './app/fonts.css'
import './app/motion.css'
import './ui/ui.css'
import './shell/shell.css'
import './shell/layout.css'
import './canvas/canvas.css'
import './files/files.css'
import './richtext/formatbar.css'
import './chat/chat.css'
import { App } from './App'
import { followSystemTheme } from './app/theme'

followSystemTheme()

const root = document.getElementById('root')
if (!root) throw new Error('index.html has no #root element')
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
