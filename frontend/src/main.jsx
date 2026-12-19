import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { api } from './api.js'

// Dev-only hook for seeding demo data from the console: await __api.post('/admin/teams/random')
if (import.meta.env.DEV) window.__api = api

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
