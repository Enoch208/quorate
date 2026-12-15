'use client'

import Tick02Icon from '@hugeicons/core-free-icons/Tick02Icon'
import Copy01Icon from '@hugeicons/core-free-icons/Copy01Icon'
import Share05Icon from '@hugeicons/core-free-icons/Share05Icon'
import { Icon } from './icon'
import { useEffect, useRef, useState } from 'react'

export function CaptainInvite({ id }: { id: string }) {
  const input = useRef<HTMLInputElement>(null)
  const [url, setUrl] = useState('')
  const [canShare, setCanShare] = useState(false)
  const [status, setStatus] = useState<'idle' | 'copied' | 'manual'>('idle')

  useEffect(() => {
    setUrl(new URL(`/join/${encodeURIComponent(id)}`, window.location.origin).href)
    setCanShare(typeof navigator.share === 'function')
  }, [id])

  useEffect(() => {
    if (status !== 'copied') return
    const timer = window.setTimeout(() => setStatus('idle'), 3000)
    return () => window.clearTimeout(timer)
  }, [status])

  function manual() {
    input.current?.focus()
    input.current?.select()
    setStatus('manual')
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      setStatus('copied')
    } catch {
      manual()
    }
  }

  async function share() {
    try {
      await navigator.share({ title: 'Join our game on Quorate', url })
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return
      manual()
    }
  }

  return (
    <div className="captain-invite">
      <h3>Invitation link</h3>
      <div>
        <input ref={input} aria-label="Invitation link" value={url} readOnly onFocus={event => {
          event.currentTarget.setSelectionRange(0, 0)
          event.currentTarget.scrollLeft = 0
        }} />
        <button type="button" disabled={!url} onClick={copy}>
          {status === 'copied' ? <Icon icon={Tick02Icon} /> : <Icon icon={Copy01Icon} />}
          <span aria-live="polite">{status === 'copied' ? 'Link copied' : 'Copy invite link'}</span>
        </button>
        {canShare && <button type="button" aria-label="Share invitation" onClick={share}><Icon icon={Share05Icon} /></button>}
      </div>
      {status === 'manual' && <p className="fine" role="status">Copy the selected link to send it to your team.</p>}
    </div>
  )
}
