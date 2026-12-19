import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api.js'

function readCache(key) {
  if (!key) return null
  try {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function writeCache(key, val) {
  if (!key || !val) return
  try {
    localStorage.setItem(key, JSON.stringify(val))
  } catch {
    // ignore storage quota errors
  }
}

// Poll an endpoint with visibility pause, jittered intervals, error backoff, and optional localStorage caching.
export function usePoll(pathOrFn, ms = 2000, opts = {}) {
  const { enabled = true, cacheKey = null, transform = null } = opts
  const [data, setData] = useState(() => readCache(cacheKey))
  const [error, setError] = useState(null)
  const [offset, setOffset] = useState(0)
  const alive = useRef(true)
  const dataRef = useRef(data)
  const errStreak = useRef(0)
  const timerRef = useRef(null)
  const seq = useRef({ issued: 0, applied: 0 })
  const pathFnRef = useRef(pathOrFn)
  const transformRef = useRef(transform)

  pathFnRef.current = pathOrFn
  transformRef.current = transform

  const load = useCallback(async () => {
    const mySeq = ++seq.current.issued
    try {
      const t0 = Date.now()
      const url = typeof pathFnRef.current === 'function' ? pathFnRef.current(dataRef.current) : pathFnRef.current
      const raw = await api.get(url)
      if (!alive.current) return
      // Ignore responses that were overtaken by a newer request (e.g. poll vs. post-submit reload)
      if (mySeq < seq.current.applied) return
      seq.current.applied = mySeq
      const merged = transformRef.current ? transformRef.current(raw, dataRef.current) : raw
      if (merged?.serverNow) setOffset(merged.serverNow - Math.round((t0 + Date.now()) / 2))
      dataRef.current = merged
      setData(merged)
      setError(null)
      errStreak.current = 0
      writeCache(cacheKey, merged)
    } catch (e) {
      if (!alive.current) return
      errStreak.current = Math.min(4, errStreak.current + 1)
      setError(e)
    }
  }, [cacheKey])

  useEffect(() => {
    alive.current = true
    if (!enabled) return undefined

    const scheduleNext = () => {
      if (!alive.current) return
      const backoff = errStreak.current > 0 ? Math.min(12000, ms * Math.pow(1.5, errStreak.current)) : ms
      const jitter = backoff * (0.85 + Math.random() * 0.3)
      timerRef.current = setTimeout(async () => {
        if (!alive.current) return
        if (!document.hidden) await load()
        scheduleNext()
      }, Math.round(jitter))
    }

    load().then(() => {
      if (alive.current) scheduleNext()
    })

    const onVisible = () => {
      if (!document.hidden && alive.current) load()
    }
    document.addEventListener('visibilitychange', onVisible)

    return () => {
      alive.current = false
      if (timerRef.current) clearTimeout(timerRef.current)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [load, ms, enabled])

  return { data, error, reload: load, offset, reconnecting: !!error && !!data }
}

// Ticks every 250 ms and returns the estimated server time.
export function useNow(offset = 0) {
  const [t, setT] = useState(() => Date.now() + offset)
  useEffect(() => {
    const id = setInterval(() => setT(Date.now() + offset), 250)
    return () => clearInterval(id)
  }, [offset])
  return t
}

export function fmtClock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  const mm = String(m).padStart(2, '0')
  const ss = String(sec).padStart(2, '0')
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

export const statusClass = (s) => `status status--${String(s).toLowerCase().replace(/\s+/g, '-')}`

export const DIFF_LABEL = {
  easy: 'Easy',
  medium: 'Medium',
  hard: 'Hard',
  very_hard: 'Very Hard',
  extreme: 'Extreme',
}

export function useHashRoute() {
  const get = () => window.location.hash.replace(/^#\/?/, '') || ''
  const [route, setRoute] = useState(get)
  useEffect(() => {
    const on = () => setRoute(get())
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  return route
}
