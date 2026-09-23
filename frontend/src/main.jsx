import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import LanAccessGate from './components/LanAccessGate.jsx'
import { installApiCredentials } from './config.js'

installApiCredentials();

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <LanAccessGate>
      <App />
    </LanAccessGate>
  </StrictMode>,
)
