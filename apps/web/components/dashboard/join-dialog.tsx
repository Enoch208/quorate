import Cancel01Icon from '@hugeicons/core-free-icons/Cancel01Icon'
import { type RefObject, useState } from 'react'
import { Arrow } from '../brand'
import { Icon } from '../icon'

function invitePath(value: string) {
  try {
    const url = new URL(value, location.origin)
    if (url.origin === location.origin && /^\/(join|dashboard\/testnet)\/[a-f0-9]{48}\/?$/.test(url.pathname)) return url.pathname
  } catch {
    return null
  }
  return null
}

export function JoinDialog({ dialog }: { dialog: RefObject<HTMLDialogElement | null> }) {
  const [error, setError] = useState(false)
  return (
    <dialog ref={dialog} className="invite-dialog" aria-labelledby="invite-title"
      onClose={event => {
        setError(false)
        event.currentTarget.querySelector('form')?.reset()
      }}>
      <form onSubmit={event => {
        event.preventDefault()
        const input = event.currentTarget.querySelector('input')
        const path = invitePath(input?.value.trim() ?? '')
        if (path) location.assign(path)
        else {
          setError(true)
          input?.focus()
        }
      }}>
        <h2 id="invite-title">Join a game</h2>
        <label htmlFor="invitation">Paste the invitation link from your captain.</label>
        <input id="invitation" name="invitation" type="text" placeholder="Invitation link" autoComplete="off"
          aria-invalid={error} aria-describedby={error ? 'invite-error' : undefined} required onChange={() => setError(false)} />
        {error && <p id="invite-error" role="alert">Use a Quorate invitation link from this site.</p>}
        <button className="pill" type="submit">Open invitation <Arrow /></button>
        <button className="icon-button" type="button" aria-label="Close invitation" onClick={() => dialog.current?.close()}><Icon icon={Cancel01Icon} /></button>
      </form>
    </dialog>
  )
}
