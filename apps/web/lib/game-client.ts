'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { GameAction, GameView, NewGame } from './games'

const endpoint = '/api/games'
const failure = 'We couldn’t reach the booking service. Check your connection and try again.'

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  let response: Response
  let data: T & { error?: unknown }
  try {
    response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(12_000), ...options })
    data = await response.json()
  } catch {
    throw new Error(failure)
  }
  if (!response.ok) throw new Error(typeof data?.error === 'string' ? data.error : failure)
  return data
}

function post(url: string, body: NewGame | GameAction, headers: Record<string, string>) {
  return request<GameView>(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}

export async function createGame(input: NewGame, key?: string) {
  await request<GameView[]>(endpoint)
  return post(endpoint, input, key ? { 'Idempotency-Key': key } : {})
}

function useFeed<T>(url: string, enabled = true) {
  const [response, setResponse] = useState<{ url: string; data: T } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const reading = useRef(false)
  const writing = useRef(false)
  const revision = useRef(0)

  const update = useCallback(async (send?: () => Promise<T>) => {
    if (writing.current || (!send && reading.current)) return null
    const ticket = ++revision.current
    if (send) {
      writing.current = true
      setBusy(true)
      setError('')
    } else {
      reading.current = true
    }
    try {
      const data = await (send ? send() : request<T>(url))
      if (ticket !== revision.current) return null
      setResponse({ url, data })
      setError((previous) => previous === failure ? '' : previous)
      return data
    } catch (reason) {
      if (ticket === revision.current) setError(reason instanceof Error ? reason.message : failure)
      return null
    } finally {
      if (!send) reading.current = false
      if (send) {
        writing.current = false
        setBusy(false)
      }
    }
  }, [url])

  const refresh = useCallback(() => {
    setError('')
    void update()
  }, [update])

  useEffect(() => {
    if (!enabled) return
    const start = window.setTimeout(refresh, 0)
    const poll = () => {
      if (!document.hidden) void update()
    }
    const timer = window.setInterval(poll, 5000)
    window.addEventListener('pageshow', poll)
    document.addEventListener('visibilitychange', poll)
    return () => {
      revision.current++
      reading.current = false
      clearTimeout(start)
      clearInterval(timer)
      document.removeEventListener('visibilitychange', poll)
      window.removeEventListener('pageshow', poll)
    }
  }, [enabled, refresh, update])

  return { data: response?.url === url ? response.data : null, error, busy, refresh, update }
}

export function useGame(id: string) {
  const url = `${endpoint}/${encodeURIComponent(id)}`
  const { data: game, update, ...state } = useFeed<GameView>(url)
  const act = useCallback(async (input: GameAction) => {
    if (!game) return null
    return update(() => post(url, input, { 'If-Match': `"${game.version}"` }))
  }, [game, url, update])
  return { game, act, ...state }
}

export function useMyGames(enabled = true) {
  const { data: games, error, refresh } = useFeed<GameView[]>(endpoint, enabled)
  return { games, error, refresh }
}
