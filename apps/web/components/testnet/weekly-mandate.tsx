import { display, football, pitch } from '@quorate/domain'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import { signMandate } from '../../lib/mandate'
import { dateLabel, dates, maximum, money, type WeeklyCommand, type WeeklyRule, type WeeklyView } from '../../lib/weekly'
import { WeeklyStatement } from './weekly-statement'

type Props = {
  view: WeeklyView
  rule: WeeklyRule
  command: WeeklyCommand
  ready: boolean
  busy: boolean
  offline?: boolean
  cancel: () => void
  submit: (command: WeeklyCommand) => Promise<void>
}

const labels = {
  save: 'Sign auto-join schedule', resume: 'Sign and resume', pause: 'Sign and pause', revoke: 'Sign and revoke',
  skip: 'Sign and skip', restore: 'Sign and restore',
}

export function MandateReview({ view, rule, command, busy, ready, offline, cancel, submit }: Props) {
  const heading = useRef<HTMLHeadingElement>(null)
  const [signing, setSigning] = useState(false)
  const [error, setError] = useState('')
  const { agent, challenge } = view
  const { operation } = command
  const expanding = operation === 'resume' || operation === 'save' || operation === 'restore'
  const available = ready && agent?.approvalKey && challenge && !(offline && expanding)
  const days = dates(rule.first)
  const counts = football.filter(rate => rate.share <= money(rule.limit)).map(rate => rate.size)
  const locked = signing || busy
  useEffect(() => { heading.current?.focus() }, [])
  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!available || locked || !agent || !challenge) return
    const form = event.currentTarget
    const code = String(new FormData(form).get('code') ?? '').trim()
    form.reset()
    if (!code) {
      setError('Enter your test wallet access code.')
      return
    }
    setError('')
    setSigning(true)
    try {
      const signature = await signMandate(agent, rule, operation, challenge)
      await submit({ ...command, data: { ...command.data, approval: { code, challenge, signature } } })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Approval failed. Review and sign again.')
    } finally {
      setSigning(false)
    }
  }
  return (
    <form className="weekly-sign" onSubmit={confirm}>
      <h3 tabIndex={-1} ref={heading}>{labels[operation]}</h3>
      {command.data.date && <p>{dateLabel(command.data.date, rule.timeZone)}</p>}
      {rule.status === 'revoked' ? <p>Stop new automatic payments. Holds can be released before settlement starts.
        A payment already in settlement may still finish.</p> :
        rule.status === 'paused' ? <p>Auto-join will stay paused until you sign a new approval to resume.</p> :
          <p>Your dedicated local agent can reserve and pay for matching games while you’re away.
            It holds your limit in stages. The venue collects only the agreed share if enough players qualify.</p>}
      <p>{rule.venue} · {rule.resource}{rule.practice && ' · Practice schedule'} · Football with captain {rule.captain}</p>
      <p>{rule.from}–{rule.to} · {rule.timeZone} · {counts.length === 1 ? counts[0] : `${counts.at(-1)}–${counts[0]}`} players</p>
      <ul className="weekly-preview" aria-label="Six weekly dates">
        {days.map(day => <li key={day}>{dateLabel(day, rule.timeZone)}{rule.skipped.includes(day) && ' · Skipped'}</li>)}
      </ul>
      <dl className="ledger">
        <div><dt>Whole pitch</dt><dd>{display(pitch)} test CKB</dd></div>
        <div><dt>Your game limit</dt><dd>{rule.limit} test CKB</dd></div>
        <div><dt>Each calendar month</dt><dd>{rule.monthly} test CKB</dd></div>
        <div><dt>Maximum fees</dt><dd>0.00 test CKB</dd></div>
        <div><dt>Six-week limit before refunds</dt><dd>{maximum(rule, rule.skipped)} test CKB</dd></div>
      </dl>
      <p className="fine">One game per date. Ends after {dateLabel(days[5], rule.timeZone)}.
        No late entry, replacements or group merges. Refunds don’t restore your budget.</p>
      <p className="fine">This is a managed Fiber testnet wallet. The operator can access its dedicated balance.
        Only use test CKB. The agent needs to be online. No unattended payments run on your phone.</p>
      <p className="fine">Pause or revoke in Weekly football. Only holds awaiting settlement can be cancelled.</p>
      {command.version > 0 && <p className="fine">Signing a change releases uncommitted automatic holds from the previous version.
        Payments already in settlement can still finish.</p>}
      {agent && <details>
        <summary>Wallet and venue keys</summary>
        <p className="fine">Player {agent.actor} · {agent.wallet}</p>
        <p className="fine">Venue · {rule.payee}</p>
        <p className="fine">Approval address · {agent.origin}</p>
      </details>}
      {error && <p role="alert">{error}</p>}
      {available ? (
        <>
          <label className="weekly-confirm">
            <input required type="checkbox" disabled={locked} />
            {expanding ? 'I approve unattended testnet payments under these limits.' :
              'I understand this change and how it affects existing holds.'}
          </label>
          <label className="weekly-code">Test wallet access code
            <input required type="password" name="code" autoComplete="off" maxLength={128} disabled={locked} />
          </label>
        </>
      ) : (
        <p role="alert">{offline && expanding ? 'Wait for the agent to reconnect before approving payments.' :
          'Open your original browser and refresh to check the registered key.'}</p>
      )}
      <div className="actions">
        <button type="submit" className="pill" disabled={locked || !available}>{signing ? 'Signing…' : labels[operation]}</button>
        <button type="button" className="plain" disabled={locked} onClick={cancel}>Cancel</button>
      </div>
    </form>
  )
}

export function MandateReceiptView({ view }: { view: WeeklyView }) {
  const { agent, rule, statement, decisions = [] } = view
  if (!agent || view.inviteOnly) return null
  const time = (iso: string) => new Date(iso).toLocaleString('en-GB', {
    timeZone: rule?.timeZone ?? 'UTC', dateStyle: 'medium', timeStyle: 'short',
  })
  return (
    <>
      {rule?.mandate && (
        <details>
          <summary>Signed approval receipt</summary>
          <p>Player {agent.actor} · Version {rule.version} · {time(rule.recordedAt)} · {rule.timeZone}</p>
          <p>{rule.venue} · {rule.resource} · {rule.status === 'revoked' ? 'Revoked' : rule.status === 'paused' ? 'Paused' : 'Active'}</p>
          <p>{rule.first} to {dates(rule.first).at(-1)} · {rule.from}–{rule.to}</p>
          <p>Signed limits in test CKB · {rule.limit} per game · {rule.monthly} per month · {maximum(rule, rule.skipped)} across six weeks · 0.00 fees</p>
          <p className="fine">Signed terms · SHA-256 · {rule.mandate.digest}</p>
          <p className="fine">Venue key · {rule.payee}</p>
        </details>
      )}
      {(statement || decisions.length > 0) && (
        <details>
          <summary>Agent history</summary>
          {statement && <WeeklyStatement agent={agent} statement={statement} />}
          {!decisions.length && <p className="fine">No agent decisions yet.</p>}
          <ol className="weekly-weeks">
            {decisions.slice(0, 24).map(item => (
              <li key={`${item.game}-${item.at}-${item.reason}`}>
                <p>{item.reason}</p>
                <p className="fine">{item.date} · Updated {time(item.at)} · {rule?.timeZone ?? 'UTC'}</p>
                {item.game !== view.context && /^[a-f0-9]{48}$/.test(item.game) &&
                  <a className="plain" href={`/dashboard/testnet/${item.game}`}>View game</a>}
              </li>
            ))}
          </ol>
        </details>
      )}
    </>
  )
}
