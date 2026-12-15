import ArrowRight02Icon from '@hugeicons/core-free-icons/ArrowRight02Icon'
import Cancel01Icon from '@hugeicons/core-free-icons/Cancel01Icon'
import InboxCheckIcon from '@hugeicons/core-free-icons/InboxCheckIcon'
import Notification02Icon from '@hugeicons/core-free-icons/Notification02Icon'
import { useRef, useState } from 'react'
import type { InboxCommand, InboxMessage, InboxView, NoticeKind } from '../../lib/inbox'
import { Icon } from '../icon'
import type { Submit } from './client'
import './inbox.css'

const titles: Record<NoticeKind, string> = {
  weekly: 'Weekly football',
  caseOpened: 'A player reported a receipt issue',
  caseUpdated: 'The venue replied to your report',
  calendar: 'Review the pitch request',
  granted: 'The venue is holding the pitch',
  threshold: 'One more player could bring the share to',
  wallet: 'Review your wallet request',
  reconnect: 'Check your payment status',
  replacement: 'A place is available',
  replaced: 'Your replacement is confirmed',
  merge: 'Review the combined game',
  mixed: 'Both captains agreed to combine groups',
  decision: 'Review the funded roster',
  booked: 'Booking confirmed',
  unfilled: 'Too few players joined',
  recovering: 'Payments are being checked',
  cancelled: 'Game cancelled',
  declined: 'The venue declined the booking',
  owed: 'Refund due',
  received: 'Refund received',
}

function heading(item: InboxMessage) {
  const title = item.resolved ? 'Refund recorded' : item.reminder ? 'Wallet request expires soon' : titles[item.kind]
  if (!item.amount) return title
  if (item.weekly) return <>{title} · Up to <span className="inbox-amount">{item.amount}</span> test CKB</>
  const each = item.kind === 'threshold'
  return <>{title}{each ? ' ' : ' · '}<span className="inbox-amount">{item.amount}</span> test CKB{each && ' each'}</>
}

function date(iso: string, timeZone: string) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
  }).format(new Date(iso))
}

function WeeklyDetails({ item }: { item: InboxMessage }) {
  const plan = item.weekly
  if (!plan) return null
  if (plan.mode === 'auto') return (
    <p className="fine">{plan.opens ?
      <>Your wallet can reserve a place from <time dateTime={plan.opens}>{date(plan.opens, item.timeZone)}</time>. Skip before then.</> :
      'Your wallet can reserve a place as soon as the venue holds the pitch. Skip before the hold starts.'}</p>
  )
  return <p className="fine">{plan.pending ? 'Waiting for the venue. ' : ''}
    {plan.mode === 'ask' ? 'Review this game before joining.' : 'This is a reminder.'} You approve each payment.</p>
}

type Props = { inbox: InboxView; busy: boolean; submit: Submit; refresh: () => void }

export function Inbox({ inbox, busy, submit, refresh }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const close = useRef<HTMLButtonElement>(null)
  const [error, setError] = useState('')
  const { messages, game, subscribed } = inbox
  const unread = messages.filter(item => !item.read).length

  function reviewSkip(date: string) {
    const button = document.getElementById(`skip-${date}`)
    const panel = button?.closest('details')
    if (!(button instanceof HTMLButtonElement) || button.disabled || !panel) {
      setError('Refresh your weekly schedule to check this date.')
      return
    }
    dialog.current?.close()
    panel.open = true
    button.focus({ preventScroll: true })
    button.scrollIntoView({ block: 'center' })
  }

  async function update(operation: InboxCommand['operation'], message: string | null = null) {
    if (busy) return
    setError('')
    const ok = await submit({ action: 'inbox', game, operation, message })
    if (!ok) setError('Your inbox couldn’t be updated. Refresh and try again.')
    if (message && dialog.current?.open) close.current?.focus({ preventScroll: true })
  }

  return (
    <>
      <button className="plain inbox-toggle" type="button" aria-haspopup="dialog" aria-label={`Inbox, ${unread} unread`}
        onClick={() => { setError(''); dialog.current?.showModal(); refresh() }}>
        <Icon icon={Notification02Icon} /><span>Inbox</span>{unread > 0 && <b>{unread}</b>}
      </button>
      <dialog ref={dialog} className="testnet-inbox" aria-labelledby="inbox-heading">
        <header>
          <h2 id="inbox-heading">{game ? 'Game inbox' : 'Inbox'}</h2>
          <span className="fine" role="status">{unread} unread</span>
          <button type="button" ref={close} className="icon-button" aria-label="Close inbox" onClick={() => dialog.current?.close()}>
            <Icon icon={Cancel01Icon} />
          </button>
        </header>
        {subscribed !== null && (
          <label className="inbox-option">
            <input type="checkbox" checked={subscribed} aria-disabled={busy}
              onChange={() => update(subscribed ? 'unsubscribe' : 'subscribe')} />
            <span>Tell me when one more player could lower the share or make this game possible.</span>
          </label>
        )}
        {error && <p role="alert">{error}</p>}
        {messages.length === 0 ? (
          <div className="inbox-empty">
            <Icon icon={InboxCheckIcon} />
            <h3>You’re up to date</h3>
            <p className="fine">{game ? 'Updates about this game will appear here.' : 'Open a game to choose price alerts.'}</p>
          </div>
        ) : (
          <ol>
            {messages.map(item => (
              <li key={item.id}>
                <div className="inbox-time">
                  {!item.read && <b>New</b>}
                  <time dateTime={item.at}>{date(item.at, item.timeZone)}</time>
                </div>
                <h3>{heading(item)}</h3>
                <p className="fine">
                  {item.practice && 'Test · '}{item.venue} · <time dateTime={item.startsAt}>{date(item.startsAt, item.timeZone)}</time>
                </p>
                <WeeklyDetails item={item} />
                {item.expires && <p className="fine">{item.weekly ? 'Joining closes' : 'Until'} <time dateTime={item.expires}>{date(item.expires, item.timeZone)}</time></p>}
                {item.resolved && <p className="fine">You’ve since received this amount from the venue.</p>}
                {item.kind === 'owed' && !item.resolved && <p className="fine">The venue owes you this amount. Check your receipt to claim it.</p>}
                {item.kind === 'received' && <p className="fine">Both wallets confirmed the transfer from the venue.</p>}
                <div className="inbox-actions">
                  <a className="plain" href={`/dashboard/testnet/${item.game}`}>Open game <Icon icon={ArrowRight02Icon} /></a>
                  {item.weekly && <a className="plain" href={`#skip-${item.weekly.date}`}
                    onClick={e => { e.preventDefault(); if (item.weekly) reviewSkip(item.weekly.date) }}>Review or skip</a>}
                  {!item.read && <button className="plain" type="button" disabled={busy}
                    onClick={() => update('read', item.id)}>Mark as read</button>}
                  <button type="button" className="plain" disabled={busy} onClick={() => update('dismiss', item.id)}>Dismiss</button>
                </div>
              </li>
            ))}
          </ol>
        )}
      </dialog>
    </>
  )
}
