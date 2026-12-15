import ArrowDown01Icon from '@hugeicons/core-free-icons/ArrowDown01Icon'
import CustomerSupportIcon from '@hugeicons/core-free-icons/CustomerSupportIcon'
import { useEffect, useRef, useState } from 'react'
import {
  type Evidence, type Issue, issues, messages, type Reply, replies, type SupportCase, type SupportCommand, type SupportView,
} from '../../lib/support'
import { Icon } from '../icon'
import './support.css'

type Controls = { busy: boolean; submit: (command: SupportCommand) => Promise<boolean> }
type Receipt = NonNullable<SupportView['receipt']>
const time = (iso: string) => new Date(iso).toUTCString()
const label = (line: Evidence) => `${line.kind}${line.amount ? ` · ${line.amount} test CKB` : ''} · ${line.state}`

function Payment({ line }: { line: Evidence }) {
  return (
    <div className="case-evidence">
      <b>{label(line)}</b>
      <p className="fine">{line.line}{line.payment && ` · Payment ${line.payment}…`}{line.fee && ` · Fee ${line.fee} test CKB`}</p>
      <p className="fine">Booking · {line.booking} · Calendar · {line.calendar}{line.approval && ` · Wallet approval ${line.approval}`}</p>
      {line.checkedAt && <p className="fine">Last wallet check · <time dateTime={line.checkedAt}>{time(line.checkedAt)}</time></p>}
    </div>
  )
}

function OpenCase({ receipt, cases, busy, submit }: Controls & { receipt: Receipt; cases: SupportCase[] }) {
  const [issue, setIssue] = useState<Issue | ''>('')
  const [id, setId] = useState(receipt.lines[0]?.line)
  const [sent, setSent] = useState<Issue | ''>('')
  const notice = useRef<HTMLParagraphElement>(null)
  const selected = receipt.lines.find(line => line.line === id)
  const find = (name: Issue | '') => cases.find(entry => entry.evidence.line === id && entry.issue === name)
  const existing = find(issue)
  const created = find(sent)
  const opened = created?.reference
  useEffect(() => {
    if (opened) notice.current?.focus()
  }, [opened])
  return (
    <form onSubmit={async event => {
      event.preventDefault()
      if (!issue || !selected || busy || existing) return
      const ok = await submit({
        action: 'support', game: receipt.game, version: receipt.version, request: { operation: 'open', line: id, issue },
      })
      if (ok) {
        setSent(issue)
        setIssue('')
      }
    }}>
      <div className="case-fields">
        <label>Receipt line
          <select required value={id} disabled={busy} onChange={event => {
            setId(event.target.value)
            setSent('')
          }}>
            {receipt.lines.map(line => <option key={line.line} value={line.line}>{line.line} · {line.amount} test CKB · {line.state}</option>)}
          </select>
        </label>
        <label>What happened?
          <select value={issue} required disabled={busy} onChange={event => {
            setIssue(event.target.value as Issue)
            setSent('')
          }}>
            <option value="">Choose an issue</option>
            {Object.entries(issues).map(([value, title]) => <option key={value} value={value}>{title}</option>)}
          </select>
        </label>
      </div>
      {selected && <Payment line={selected} />}
      <p className="fine">The venue can review this receipt line and the issue you choose. Your private limit stays hidden.
        {' '}Reporting a problem won’t change the booking or move funds.</p>
      {existing ? <p role="status">See case {existing.reference} below for this issue.</p> :
        <button className="pill" type="submit" disabled={busy || !issue || !selected}>Submit report</button>}
      {created && <p role="status" tabIndex={-1} ref={notice}>Case {created.reference} opened. Follow its progress below.</p>}
    </form>
  )
}

function Respond({ entry, busy, submit }: Controls & { entry: SupportCase }) {
  const [choice, choose] = useState<Reply | ''>('')
  const reply = entry.replies.find(value => value === choice)
  if (!entry.replies.length) return null
  return (
    <form onSubmit={async event => {
      event.preventDefault()
      if (!busy && reply && await submit({
        action: 'support', game: entry.game, version: entry.version,
        request: { operation: 'respond', reference: entry.reference, revision: entry.history.length, reply },
      })) choose('')
    }}>
      <label>Case update
        <select value={choice} required disabled={busy} onChange={event => choose(event.target.value as Reply)}>
          <option value="">Choose a response</option>
          {entry.replies.map(key => <option key={key} value={key}>{replies[key]}</option>)}
        </select>
      </label>
      {reply && <p className="fine">Response preview · {messages[reply]}</p>}
      <button className="plain" type="submit" disabled={!reply || busy}>Send update</button>
    </form>
  )
}

function Ticket({ entry, venue, current, submit, busy }: Controls & { entry: SupportCase; venue: boolean; current: boolean }) {
  const last = entry.history[entry.history.length - 1]
  return (
    <section className="case-record">
      <h3>{issues[entry.issue]} · {entry.status}</h3>
      <p className="fine">{entry.reference} · {entry.venue}</p>
      <p>{messages[last.update]}</p>
      {entry.nextReview && <p className="fine">Review target · <time dateTime={entry.nextReview}>{time(entry.nextReview)}</time></p>}
      <Payment line={entry.evidence} />
      <details>
        <summary>Case history <Icon icon={ArrowDown01Icon} /></summary>
        <ol>
          {entry.history.map(event => <li key={event.revision}>
            <p>{messages[event.update]}</p>
            <p className="fine">{time(event.at)} · {label(event.evidence)}</p>
          </li>)}
        </ol>
      </details>
      {!current ? <a className="plain" href={`/dashboard/testnet/${entry.game}`}>Review receipt</a> :
        venue ? <Respond key={`${entry.version}-${last.revision}`} entry={entry} busy={busy} submit={submit} /> :
        entry.status === 'Closed' && <button className="plain" type="button" disabled={busy} onClick={() => submit({
          action: 'support', game: entry.game, version: entry.version,
          request: {
            operation: 'open', line: entry.evidence.line, issue: entry.issue,
            appeal: { reference: entry.reference, revision: last.revision },
          },
        })}>Request another review</button>}
    </section>
  )
}

export function SupportPanel({ support, busy, submit }: Controls & { support?: SupportView }) {
  if (!support) return null
  return (
    <details className="receipt-support">
      <summary><Icon icon={CustomerSupportIcon} />{support.receipt ? 'Report a problem' : 'Support cases'}
        {support.cases.length > 0 && <span>{support.cases.length}</span>}<Icon icon={ArrowDown01Icon} />
      </summary>
      {support.receipt && <OpenCase receipt={support.receipt} cases={support.cases} busy={busy} submit={submit} />}
      {support.venue && <p className="fine">Responses appear on the player’s receipt. Only a verified release or refund can close a payment case.</p>}
      {support.cases.map(entry => <Ticket key={entry.reference} entry={entry} venue={support.venue}
        current={!!support.current} busy={busy} submit={submit} />)}
    </details>
  )
}
