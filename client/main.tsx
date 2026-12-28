import '@fontsource-variable/geist/wght.css'
import '@fontsource-variable/geist-mono/wght.css'
import './styles/tokens.css'
import './styles/base.css'
import './styles/shell.css'
import './styles/ui.css'
import './styles/settings.css'
import './styles/charts.css'
import { createRoot } from 'react-dom/client'
import { App } from './app/app.tsx'
import { keepPage } from './ui/drop.ts'
import { watchPresses } from './ui/press.ts'

keepPage()
watchPresses()
createRoot(document.getElementById('app')!).render(<App />)
