import { useCallback, useEffect, useRef, useState } from 'react'
import type { LiveView, Play } from '../../lib/live'

const offline = 'We can’t reach the game. The amounts below may be out of date.'
const interrupted = 'We couldn’t confirm that request. Check the latest amounts before trying again.'

async function request(input?: Play): Promise<LiveView> {
  const response = await fetch('/api/testnet', {
    cache: 'no-store', signal: AbortSignal.timeout(input ? 30_000 : 10_000),
    ...(input && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }),
  })
  const data = await response.json()
  if (!response.ok) {
    const message = typeof data?.error === 'string' ? data.error : interrupted
    throw new Error(/\b(judges?|desks?|roles?|P\d\d|V|codes?)\b/i.test(message) ? interrupted : message)
  }
  if (typeof data?.available !== 'boolean') throw new Error('Open the live game at live.usequorate.xyz.')
  return data
}

export function useLive() {
  const [view, setView] = useState<LiveView>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [watched, setWatched] = useState(false)
  const sequence = useRef(0)
  const writing = useRef(false)
  const reading = useRef(false)
  const update = useCallback(async (input?: Play, refresh = false) => {
    if (writing.current || (reading.current && !input)) return
    const ticket = ++sequence.current
    writing.current = !!input
    reading.current = !input
    if (input) setBusy(true)
    try {
      const next = await request(input)
      if (sequence.current !== ticket) return
      setView(next)
      if (next.watching) setWatched(true)
      if (next.current) setWatched(false)
      if (input || refresh || next.watching || next.receipt?.limit) setError('')
      if (input) {
        window.scrollTo({ top: 0, behavior: 'instant' })
        requestAnimationFrame(() => document.querySelector('h1')?.focus({ preventScroll: true }))
      }
    } catch (reason) {
      if (sequence.current === ticket) setError(reason instanceof Error && reason.constructor === Error ?
        reason.message : input ? interrupted : offline)
    } finally {
      if (sequence.current === ticket) {
        writing.current = false
        reading.current = false
        setBusy(false)
      }
    }
  }, [])
  useEffect(() => {
    void update()
    return () => {
      sequence.current++
      reading.current = false
    }
  }, [update])
  const delay = view?.watching ? 2500 : view?.current && !view.current.complete ? 1200 : 10000
  useEffect(() => {
    const poll = () => {
      if (!document.hidden) void update()
    }
    const timer = setInterval(poll, delay)
    document.addEventListener('visibilitychange', poll)
    window.addEventListener('pageshow', poll)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', poll)
      window.removeEventListener('pageshow', poll)
    }
  }, [delay, update])
  return { view, busy, error, watched, play: (input: Play) => update(input), refresh: () => update(undefined, true) }
}
