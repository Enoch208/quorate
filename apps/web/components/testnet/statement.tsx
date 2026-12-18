import ArrowDown01Icon from '@hugeicons/core-free-icons/ArrowDown01Icon'
import { type ReactNode, useEffect, useRef } from 'react'
import { amount } from '../../lib/games'
import type { LiveGame, Proof } from '../../lib/testnet'
import { Icon } from '../icon'
import { Ledger } from '../receipt'
import { CalendarReceipt } from './calendar'

type Rows = [string, bigint][]

function personal(game: LiveGame) {
  const rows: Rows = []
  if (game.limit) rows.push([game.exactEight ? 'Fixed share' : 'Private limit', amount(game.limit)])
  const held = amount(game.held)
  const paid = amount(game.paid)
  const released = amount(game.released)
  const owed = amount(game.owed)
  const received = amount(game.received)
  if (released) rows.push(['Released without charge', released])
  if (held && paid) rows.push(['Still on hold', held])
  if (held && !paid) rows.push(['Paid', paid], ['On hold', held])
  else rows.push(['Paid', paid])
  if (received || owed) rows.push(['Received back', received])
  if (owed) rows.push(['Still owed to you', owed])
  else if (received && paid >= received) rows.push(['Net paid', paid - received])
  return rows
}

function team({ totals, inventory }: LiveGame) {
  const paid = amount(totals.paid)
  const received = amount(totals.received)
  const owed = amount(totals.owed)
  const rows: Rows = [
    ['Collected from players', paid],
    ['Returned to players', received],
    ['Still owed to players', owed],
  ]
  if (inventory?.review?.status === 'checking') return rows
  if (paid >= received + owed) rows.push([owed ? 'Venue after returns' : 'Venue proceeds', paid - received - owed])
  return rows
}

const kind = { hold: 'Payment hold', refund: 'Refund', compensation: 'Reimbursement' }

function Evidence({ proof }: { proof: Proof }) {
  return (
    <li>
      <div className="fiber-proof-title">
        <b>{proof.replacement ? 'Replacement refund' : kind[proof.kind]} · {proof.amount} test CKB</b>
        <span>{proof.status}</span>
      </div>
      <dl>
        {proof.sender && <div><dt>Sender</dt><dd>{proof.sender}</dd></div>}
        {proof.receiver && <div><dt>Recipient</dt><dd>{proof.receiver}</dd></div>}
        {proof.fee !== null && <div><dt>Network fee</dt><dd>{proof.fee} test CKB</dd></div>}
        {proof.verifiedAt && <div><dt>Checked</dt><dd><time dateTime={proof.verifiedAt}>{new Date(proof.verifiedAt).toUTCString()}</time></dd></div>}
        {proof.hash && <div><dt>Payment hash</dt><dd><code>{proof.hash}</code></dd></div>}
      </dl>
    </li>
  )
}

export function Statement({ game, venue, children }: { game: LiveGame; venue: boolean; children?: ReactNode }) {
  const showPersonal = !venue && !!(game.limit || game.proofs.length || amount(game.owed) > 0n)
  const heading = useRef<HTMLHeadingElement>(null)
  const opened = useRef(false)
  const canOpen = showPersonal && !game.walletRequest
  useEffect(() => {
    if (!canOpen || opened.current || window.location.hash !== '#receipt' || !heading.current) return
    opened.current = true
    heading.current.focus({ preventScroll: true })
    heading.current.scrollIntoView({ block: 'center' })
  }, [canOpen])
  return (
    <>
      {(venue || showPersonal) && (
        <>
          <div className="statement-heading">
            <h3 ref={heading} tabIndex={-1}>{venue ? 'Venue totals' : 'Your receipt'}</h3>
            <span>test CKB</span>
          </div>
          <Ledger rows={venue ? team(game) : personal(game)} />
        </>
      )}
      {children}
      {(venue || showPersonal || game.captain) && <CalendarReceipt game={game} />}
      {!venue && (
        <details>
          <summary>Team totals <Icon icon={ArrowDown01Icon} /></summary>
          <p className="fine">All amounts in test CKB, excluding network fees.</p>
          <Ledger rows={team(game)} />
        </details>
      )}
      {game.proofs.length > 0 && (
        <details>
          <summary>Payment details ({game.proofs.length}) <Icon icon={ArrowDown01Icon} /></summary>
          <p className="fine">Fiber testnet only. The totals above exclude network fees. Each transfer shows the latest available evidence.</p>
          <ol className="fiber-proofs">
            {game.proofs.map((proof, index) => (
              <Evidence proof={proof} key={proof.hash ?? `${proof.kind}-${proof.amount}-${index}`} />
            ))}
          </ol>
        </details>
      )}
    </>
  )
}
