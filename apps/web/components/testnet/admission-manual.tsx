import ArrowDown01Icon from '@hugeicons/core-free-icons/ArrowDown01Icon'
import { type FormEvent, useEffect, useState } from 'react'
import { type AdmissionCommand, admissionReasons, type ProvisionalCheck, type VenueAdmission } from '../../lib/admission'
import type { LiveGame } from '../../lib/testnet'
import { Icon } from '../icon'
import type { Submit } from './client'
import { localTime } from './venue'

type Props = { game: LiveGame; desk: VenueAdmission; stale: boolean; busy: boolean; submit: Submit }

function readPending(key: string): ProvisionalCheck[] {
  const value: unknown = JSON.parse(sessionStorage.getItem(key) ?? '[]')
  if (!Array.isArray(value) || !value.every(row => row?.method === 'provisional' && row.reason === 'Network outage' &&
    typeof row.seat === 'string' && /^[a-f0-9]{32}$/.test(row.seat) &&
    typeof row.at === 'string' && Number.isFinite(Date.parse(row.at)))) throw new Error('Invalid provisional entry.')
  return value
}

export function AdmissionManual({ game, desk, stale, busy, submit }: Props) {
  const key = `quorate.check-in.${game.id}`
  const [pending, setPending] = useState<ProvisionalCheck[]>([])
  const [message, setMessage] = useState('')
  const [online, setOnline] = useState(true)
  useEffect(() => {
    function refresh() {
      setOnline(navigator.onLine)
    }
    try {
      setPending(readPending(key))
    } catch {
      setMessage('Couldn’t load saved entries. Check this device’s attendance records before continuing.')
    }
    refresh()
    window.addEventListener('online', refresh)
    window.addEventListener('offline', refresh)
    return () => {
      window.removeEventListener('online', refresh)
      window.removeEventListener('offline', refresh)
    }
  }, [key])

  function save(queue: ProvisionalCheck[]) {
    try {
      if (queue.length) sessionStorage.setItem(key, JSON.stringify(queue))
      else sessionStorage.removeItem(key)
      setPending(queue)
      setMessage('')
    } catch {
      setMessage('Couldn’t save the change on this device. Keep a separate attendance record.')
    }
  }

  const offline = stale || !online
  const eligible = desk.roster.filter(row => !row.checkedAt && !pending.some(item => item.seat === row.seat))
  const check = (request: AdmissionCommand['request']) => submit({ action: 'attendance', game: game.id, request })
  async function manual(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = new FormData(event.currentTarget)
    const row = eligible.find(item => item.seat === form.get('seat'))
    if (!row || !form.has('verified')) return
    const reason = admissionReasons.find(item => item === form.get('reason'))
    if (offline) {
      const entry: ProvisionalCheck = {
        method: 'provisional', seat: row.seat, at: new Date().toISOString(), reason: 'Network outage',
      }
      save([...pending, entry])
    } else if (reason) {
      await check({ method: 'manual', seat: row.seat, reason })
    }
  }

  return (
    <>
      {message && <p role="alert">{message}</p>}
      {!!pending.length && <div className="admission-pending">
        <p className="fiber-warning" role="status">
          Provisional entries are saved only in this tab. Reconnect and review them within 24 hours.
        </p>
        {pending.map(entry => {
          const row = desk.roster.find(item => item.seat === entry.seat)
          const clear = () => save(pending.filter(item => item.seat !== entry.seat))
          return (
            <div key={entry.seat}>
              <p>{row?.player ?? 'Pass revoked'} · {localTime(game, entry.at)}</p>
              {row && !row.checkedAt && <button className="plain" type="button" disabled={busy || offline}
                onClick={async () => { if (await check(entry)) clear() }}>Confirm entry</button>}
              <button className="plain" type="button" disabled={busy} onClick={clear}>
                {row?.checkedAt ? 'Clear saved copy' : 'Discard local entry'}
              </button>
            </div>
          )
        })}
      </div>}
      {desk.open && !!eligible.length && <details key={String(offline)}>
        <summary>{offline ? 'Provisional check-in' : 'Manual check-in'}<Icon icon={ArrowDown01Icon} /></summary>
        {offline && <p>Refresh to check the roster. If you’re offline, save an entry here only if venue policy allows it.</p>}
        <form className="admission-manual" onSubmit={manual} key={eligible.map(item => item.seat).join('/')}>
          <label>Player
            <select required name="seat" defaultValue="" disabled={busy}>
              <option value="" disabled>Choose player</option>
              {eligible.map(row => <option key={row.seat} value={row.seat}>{row.player}</option>)}
            </select>
          </label>
          {!offline && <label>Reason
            <select required name="reason" defaultValue="" disabled={busy}>
              <option value="" disabled>Choose reason</option>
              {admissionReasons.map(item => <option key={item}>{item}</option>)}
            </select>
          </label>}
          <label className="fiber-attestation">
            <input type="checkbox" required name="verified" disabled={busy} />
            <span>I’ve verified this player’s identity and place on the roster.</span>
          </label>
          <button className="plain" type="submit" disabled={busy}>
            {offline ? 'Save provisional entry' : 'Check in manually'}
          </button>
        </form>
      </details>}
    </>
  )
}
