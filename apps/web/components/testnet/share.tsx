import ArrowUpRight01Icon from '@hugeicons/core-free-icons/ArrowUpRight01Icon'
import Copy01Icon from '@hugeicons/core-free-icons/Copy01Icon'
import { useRef, useState } from 'react'
import { Icon } from '../icon'

function invited(origin: string, id: string) {
  if (!URL.canParse(origin) || !/^[0-9a-f]{48}$/.test(id)) return null
  const host = new URL(origin)
  if (host.protocol !== 'https:' || host.origin !== origin) return null
  return new URL(`/dashboard/testnet/${id}`, host).href
}

export function Share({ id, phoneOrigin, mac }: { id: string; phoneOrigin?: string; mac?: boolean }) {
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
      <h3>{phone ? 'Phone invitation' : mac ? 'Mac invitation' : 'Share the invitation'}</h3>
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
      <p className="fine" role="status">{status || (mac ? 'Use this link on the Mac for everyone except P10.' :
        !phone && 'Share this link only. Each tester uses their own access code.')}</p>
    </section>
  )
}
