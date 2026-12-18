import { useCallback, useEffect, useRef, useState } from 'react'
import type { Command, TestnetView } from '../../lib/testnet'
import { publicTeamOrigin } from '../../lib/team-origin'
import { focusBooking } from '../game-shell'

const endpoint = '/api/testnet'
const offline = 'We couldn’t reach Fiber testnet. Check your connection and refresh.'
const uncertain = 'We couldn’t verify that request. Refresh to check its status before trying again.'

export type Submit = (command: Command) => Promise<boolean>
class GameChanged extends Error {}

async function request(url: string, command?: Command, actor?: string | null): Promise<TestnetView> {
  let response: Response
  let data: TestnetView & { error?: string; refreshGame?: boolean }
  try {
    const target = location.origin === publicTeamOrigin ? url.replace(endpoint, '/api/team') : url
    response = await fetch(target, {
      cache: 'no-store', redirect: 'error',
      signal: AbortSignal.timeout(command ? 30_000 : 12_000),
      ...(command && {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(actor && { 'X-Quorate-Actor': actor }) },
        body: JSON.stringify(command),
      }),
    })
    data = await response.json()
  } catch {
    throw new Error(command ? uncertain : offline)
  }
  if (response.status === 409 && data.refreshGame === true) throw new GameChanged(data.error)
  if (!response.ok) throw new Error(data.error || (command ? uncertain : offline))
  return data
}

export function useTestnet(id?: string) {
  const url = id ? `${endpoint}?id=${encodeURIComponent(id)}` : endpoint
  const [view, setView] = useState<TestnetView | null>(null)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const [notice, setNotice] = useState('')
  const [stale, setStale] = useState('')
  const [checking, setChecking] = useState(false)
  const revision = useRef(0)
  const writing = useRef(false)
  const reading = useRef(false)

  const read = useCallback(async (manual = false, checkWallet = false) => {
    if (writing.current || (reading.current && !manual)) return
    if (checkWallet) setChecking(true)
    reading.current = true
    const ticket = ++revision.current
    try {
      const data = await request(url)
      if (ticket !== revision.current) return
      setView(data)
      setStale('')
      if (manual) {
        setFailure('')
        setNotice('')
      }
    } catch (reason) {
      if (ticket === revision.current) setStale(reason instanceof Error ? reason.message : offline)
    } finally {
      if (ticket === revision.current) {
        reading.current = false
        setChecking(false)
      }
    }
  }, [url])

  const interactive = view?.wallet === 'interactive' || !!view?.phone
  const pending = interactive && !!view.game && (
    !!view.game.walletRequest || view.game.pendingCount > 0 ||
    view.game.proofs.some(proof => !proof.verifiedAt || proof.status === 'In progress')
  )
  useEffect(() => {
    const resume = () => {
      if (!document.hidden) void read(false, interactive)
    }
    window.addEventListener('focus', resume)
    document.addEventListener('visibilitychange', resume)
    return () => {
      window.removeEventListener('focus', resume)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [interactive, read])

  useEffect(() => {
    void read(true)
    return () => {
      revision.current++
      reading.current = false
    }
  }, [read])

  useEffect(() => {
    const poll = () => {
      if (!document.hidden) void read()
    }
    const timer = setInterval(poll, pending ? 1500 : 5000)
    window.addEventListener('pageshow', poll)
    return () => {
      clearInterval(timer)
      window.removeEventListener('pageshow', poll)
    }
  }, [read, pending])

  const submit: Submit = async (command) => {
    if (writing.current) return false
    writing.current = true
    reading.current = false
    setChecking(false)
    const ticket = ++revision.current
    setBusy(true)
    setFailure('')
    setNotice('')
    try {
      const actor = command.action === 'login' || command.action === 'logout' ? null : view?.actor
      const scoped = view?.phone || command.action === 'inbox' || command.action === 'support'
      const data = await request(scoped ? url : endpoint, command, actor)
      if (ticket !== revision.current) return false
      if (command.action === 'login' || command.action === 'logout' || command.action === 'switch') {
        setView(current => current?.phone ? { ...current, actor: null, game: null } : null)
        setStale('')
        const refreshed = await request(url)
        if (ticket !== revision.current) return false
        setView(refreshed)
      } else if ((command.action === 'create' || command.action === 'publish') && data.game) {
        location.assign(`/dashboard/testnet/${encodeURIComponent(data.game.id)}`)
      } else {
        setView(data)
      }
      setStale('')
      const openingReceipt = command.action === 'login' && id && window.location.hash === '#receipt'
      if (!openingReceipt && command.action !== 'inbox' && command.action !== 'support' && command.action !== 'weekly') {
        focusBooking()
      }
      return true
    } catch (reason) {
      // A rejected version permits a fresh read, never a replay of the player's decision.
      if (ticket === revision.current && id && reason instanceof GameChanged) {
        try {
          const fresh = await request(url)
          if (ticket !== revision.current) return false
          setView(fresh)
          setStale('')
          if (fresh.actor === view?.actor && fresh.game?.id === id)
            setNotice('The game changed. We refreshed the details. Review them before you decide again.')
          focusBooking()
          return false
        } catch {
          if (ticket === revision.current) setStale(offline)
        }
      }
      if (ticket === revision.current) {
        setFailure(reason instanceof Error ? reason.message : uncertain)
        if (command.action !== 'inbox') focusBooking()
      }
      return false
    } finally {
      writing.current = false
      if (ticket === revision.current) setBusy(false)
    }
  }

  return { view, failure: stale || failure, notice, busy, checking, submit, refresh: () => read(true, interactive) }
}
