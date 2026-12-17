import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  // StrictMode is off: @react-three/fiber's Canvas triggers a React 19 'unmount while rendering' error under its dev double-mount.
  <App />,
)
