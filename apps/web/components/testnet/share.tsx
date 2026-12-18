import ArrowUpRight01Icon from '@hugeicons/core-free-icons/ArrowUpRight01Icon'
import Copy01Icon from '@hugeicons/core-free-icons/Copy01Icon'
import { useEffect, useRef, useState } from 'react'
import { Icon } from '../icon'

function invited(origin: string, id: string) {
  if (!URL.canParse(origin) || !/^[0-9a-f]{48}$/.test(id)) return null
  const host = new URL(origin)
  if (host.protocol !== 'https:' || host.origin !== origin) return null
  return new URL(`/dashboard/testnet/${id}`, host).href
}

export function Share({ id, phoneOrigin, mac, venue }: { id: string; phoneOrigin?: string; mac?: boolean; venue?: boolean }) {
  const phone = phoneOrigin !== undefined
  const url = phone ? invited(phoneOrigin, id) : new URL(`/dashboard/testnet/${id}`, location.origin).href
  const [status, setStatus] = useState('')
  const input = useRef<HTMLInputElement>(null)
  async function copy() {
    if (!url) return
    try {
      await navigator.clipboard.writeText(url)
      setStatus(phone ? 'Phone link copied.' : 'Invitation link copied.')
    } catch {
      input.current?.select()
      setStatus('Select and copy the invitation link.')
    }
  }
  if (!url) return <p className="fiber-warning" role="alert">Phone invitation unavailable. Check the phone address and refresh.</p>
  return (
    <section className="fiber-share">
      <h3>{phone ? 'Phone invitation' : mac ? venue ? 'Staff link' : 'Mac invitation' : 'Share the invitation'}</h3>
      {phone && <p className="fine">For player P10 only. Send this link to the phone and keep the access code separate.</p>}
      <div>
        <input aria-label={phone ? 'Phone invitation link' : 'Testnet invitation link'} ref={input}
          value={url} readOnly onFocus={event => event.target.select()} />
        {!phone && (
          <button type="button" className="icon-button" aria-label="Copy testnet link" onClick={copy}>
            <Icon icon={Copy01Icon} />
          </button>
        )}
      </div>
      {phone && (
        <div className="fiber-share-actions">
          <button type="button" className="plain" onClick={copy}><Icon icon={Copy01Icon} />Copy phone link</button>
          <a href={url} className="plain" target="_blank" rel="noopener noreferrer">
            Open phone invitation <Icon icon={ArrowUpRight01Icon} />
          </a>
        </div>
      )}
      <p className="fine" role="status">{status || (mac ? venue ? 'Keep this link with staff. The venue sends a separate link and code to each player.' : 'Use this link on the Mac for everyone except P10.' :
        !phone && 'Share this link only. Each tester uses their own access code.')}</p>
    </section>
  )
}

function PlayerCode({ id, independent }: { id: string; independent?: boolean }) {
  const [seat, select] = useState('P01')
  const [visible, show] = useState(false)
  const [code, setCode] = useState('')
  const [status, setStatus] = useState('')
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!visible) return
    const controller = new AbortController()
    const hide = () => {
      controller.abort()
      show(false)
      setCode('')
      setStatus('')
    }
    async function reveal() {
      try {
        const response = await fetch(`/api/player-code?id=${id}`, {
          method: 'POST', cache: 'no-store', redirect: 'error',
          headers: { 'Content-Type': 'application/json', 'X-Quorate-Actor': 'V' },
          body: JSON.stringify({ seat }), signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
        })
        const data = await response.json()
        if (!response.ok || data.seat !== seat || typeof data.code !== 'string' || !/^[a-f0-9]{16}$/.test(data.code))
          throw new Error()
        if (!controller.signal.aborted) setCode(data.code)
      } catch {
        if (!controller.signal.aborted) {
          show(false)
          setStatus('Couldn’t get the code. Refresh the venue desk and try again.')
        }
      }
    }
    const onVisibility = () => { if (document.hidden) hide() }
    const timer = window.setTimeout(hide, 60000)
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', hide)
    void reveal()
    return () => {
      controller.abort()
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', hide)
    }
  }, [id, seat, visible])
  async function copy() {
    try {
      await navigator.clipboard.writeText(code)
      setStatus(`Code copied for ${seat}. Send it privately.`)
    } catch {
      input.current?.select()
      setStatus('Select and copy the code.')
    }
  }
  return (
    <>
      <div className="fiber-share-actions">
        <label className="fiber-seat">Player
          <select value={seat} onChange={event => {
            show(false)
            setCode('')
            setStatus('')
            select(event.target.value)
          }}>
            {Array.from({ length: independent ? 10 : 9 }, (_, i) => `P${String(i + 1).padStart(2, '0')}`).map(player => <option key={player}>{player}</option>)}
          </select>
        </label>
        <button type="button" className="plain" aria-expanded={visible} onClick={() => {
          setStatus('')
          setCode('')
          show(!visible)
        }}>{visible ? 'Hide code' : `Show ${seat} code`}</button>
      </div>
      {code && <div>
        <input ref={input} aria-label={`Private code for ${seat}`} value={code} readOnly onFocus={e => e.target.select()} />
        <button type="button" className="icon-button" aria-label={`Copy ${seat} code`} onClick={copy}><Icon icon={Copy01Icon} /></button>
      </div>}
      <p className="fine" role="status">{status || (visible && !code ? 'Getting code…' : code && 'This code hides after one minute.')}</p>
    </>
  )
}

export function TeamInvitations({ id, origin, independent }: { id: string; origin: string; independent?: boolean }) {
  const [status, setStatus] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const url = invited(origin, id)
  if (!url) return <p role="alert">Check the team address and refresh.</p>
  return (
    <section className="fiber-share">
      <h3>Invite players P01–{independent ? 'P10' : 'P09'}</h3>
      <p className="fine">{independent ?
        'Share the team link. Send each code privately to the player who paired that seat’s wallet. Keep staff codes private.' :
        'Share the team link. Give each player their own code privately. Keep the staff codes to yourself.'}</p>
      <div>
        <input ref={input} aria-label="Team invitation link" value={url} readOnly onFocus={e => e.target.select()} />
        <button type="button" className="icon-button" aria-label="Copy team link" onClick={async () => {
          try {
            await navigator.clipboard.writeText(url)
            setStatus('Team link copied.')
          } catch {
            input.current?.select()
            setStatus('Select and copy the team link.')
          }
        }}><Icon icon={Copy01Icon} /></button>
      </div>
      <p className="fine" role="status">{status}</p>
      <PlayerCode key={id} id={id} independent={independent} />
    </section>
  )
}
