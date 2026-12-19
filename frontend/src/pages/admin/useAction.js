import { useCallback, useEffect, useRef, useState } from 'react'

// Runs an async admin action with a confirm prompt, busy flag and auto-dismissing flash message.
export function useAction(after) {
  const [busy, setBusy] = useState(false)
  const [flash, setFlashState] = useState(null)
  const timer = useRef(null)

  const setFlash = useCallback((f) => {
    clearTimeout(timer.current)
    setFlashState(f)
    if (f) timer.current = setTimeout(() => setFlashState(null), f.type === 'error' ? 10000 : 5000)
  }, [])

  useEffect(() => () => clearTimeout(timer.current), [])

  const run = async (fn, { confirm: question, success } = {}) => {
    if (question && !window.confirm(question)) return
    setBusy(true)
    setFlash(null)
    try {
      const out = await fn()
      if (success) setFlash({ type: 'success', text: typeof success === 'function' ? success(out) : success })
      await after?.()
      return out
    } catch (e) {
      setFlash({ type: 'error', text: e.message })
    } finally {
      setBusy(false)
    }
  }

  return { busy, flash, setFlash, run }
}
