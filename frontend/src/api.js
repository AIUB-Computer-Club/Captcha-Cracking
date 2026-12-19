// API client. Two modes, chosen at build time:
//
//   VITE_API_MODE=local   (default) — everything runs in this browser and is saved
//                          in localStorage. Good for demos / UI work, NOT for the event.
//   VITE_API_MODE=server  — calls the real backend at VITE_API_BASE (e.g. https://acc.example.com/api).
//
// Both modes use the exact same endpoints and JSON — see docs/BACKEND.md.
import { localRequest } from './local/router.js'

export const API_MODE = import.meta.env.VITE_API_MODE === 'server' ? 'server' : 'local'
const BASE = (import.meta.env.VITE_API_BASE || '/api').replace(/\/$/, '')

export class ApiError extends Error {
  constructor(message, status) {
    super(message)
    this.status = status
  }
}

async function serverRequest(method, path, body) {
  const controller = new AbortController()
  const timeoutMs = method === 'GET' ? 8000 : 10000
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  let res
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      credentials: 'include', // PHP session cookie
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    })
  } catch (e) {
    if (e?.name === 'AbortError') {
      throw new ApiError('Network request timed out — retrying.', 408)
    }
    throw new ApiError('Network connection lost — check Wi-Fi/LAN.', 0)
  } finally {
    clearTimeout(timer)
  }
  const type = res.headers.get('Content-Type') || ''
  const data = type.includes('application/json') ? await res.json().catch(() => ({})) : await res.text()
  if (!res.ok) throw new ApiError(data?.error || `Request failed (${res.status})`, res.status)
  return data
}

async function request(method, path, body) {
  if (API_MODE === 'server') return serverRequest(method, path, body)
  try {
    return await localRequest(method, path, body)
  } catch (e) {
    throw new ApiError(e.message, e.status || 500)
  }
}

export const api = {
  get: (p) => request('GET', p),
  post: (p, b = {}) => request('POST', p, b),
  put: (p, b = {}) => request('PUT', p, b),
  del: (p) => request('DELETE', p),
}

export function downloadText(filename, text, type = 'text/csv') {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type }))
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
