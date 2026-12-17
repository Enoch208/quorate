import ArrowDown01Icon from '@hugeicons/core-free-icons/ArrowDown01Icon'
import { amount } from '../../lib/games'
import type { Progress, Receipt } from '../../lib/live'
import { Icon } from '../icon'
import { Ledger } from '../receipt'

export function Proof({ receipt }: { receipt: Receipt }) {
  const entries = receipt.proofs.filter(proof => proof.hash)
  if (!entries.length) return null
  const ordered = [...entries.filter(p => p.yours), ...entries.filter(p => !p.yours)]
  return (
    <details className="live-proof">
      <summary>Proof · {entries.length} payment hashes <Icon icon={ArrowDown01Icon} /></summary>
      <p>Each hash identifies one hold or return on Fiber. Times show the last wallet check in UTC.</p>
      <ol>
        {ordered.map(p => (
          <li key={p.hash}>
            <strong>{p.yours ? 'Your' : 'Teammate’s'} {p.kind === 'hold' ? 'hold' : 'refund'} · {p.amount} test CKB</strong>
            <span>{p.status}{p.verifiedAt && <> · <time dateTime={p.verifiedAt}>{p.verifiedAt.slice(11, 19)} UTC</time></>}</span>
            <code>{p.hash}</code>
          </li>
        ))}
      </ol>
    </details>
  )
}

type Lines = [string, bigint][]

function Personal({ receipt }: { receipt: Receipt }) {
  const rows: Lines = []
  if (receipt.limit) rows.push(['Your limit', amount(receipt.limit)])
  if (amount(receipt.held)) rows.push(['On hold', amount(receipt.held)])
  rows.push(['Released without charge', amount(receipt.released)], ['You paid', amount(receipt.paid)])
  if (amount(receipt.owed)) rows.push(['Still owed to you', amount(receipt.owed)])
  if (amount(receipt.received)) rows.push(['You received back', amount(receipt.received)])
  rows.push(['Net paid', amount(receipt.paid) - amount(receipt.received)])
  return (
    <>
      <h2>Your receipt · test CKB</h2>
      <Ledger rows={rows} />
    </>
  )
}

export function Result({ game, receipt }: { game: Progress; receipt?: Receipt }) {
  const rows: Lines = []
  if (amount(game.held)) rows.push(['Still on hold', amount(game.held)])
  const holds = (count: number) => `${count} ${count === 1 ? 'hold' : 'holds'}`
  rows.push([`Collected · ${holds(game.paidCount)}`, amount(game.collected)],
    [`Released · ${holds(game.releaseCount)}`, amount(game.released)])
  if (amount(game.owed)) rows.push(['Refunds due', amount(game.owed)])
  if (game.booked || game.refundCount) rows.push([`Refunded · ${game.refundCount} ${game.refundCount === 1 ? 'player' : 'players'}`, amount(game.refunded)])
  rows.push(['Venue balance change', amount(game.collected) - amount(game.refunded)])
  return (
    <>
      {receipt?.limit && <Personal receipt={receipt} />}
      <h2>Team payments · test CKB</h2>
      <Ledger rows={rows} />
      {game.pending > 0 && <p>Still checking {game.pending} {game.pending === 1 ? 'hold' : 'holds'}.</p>}
      <p className="fine">{game.checked ? <>Last verified on Fiber at <time dateTime={game.checked}>
        {game.checked.slice(11, 19)} UTC</time>.</> : 'No payments verified yet.'} Released holds were never charged.</p>
      {receipt && <Proof receipt={receipt} />}
    </>
  )
}
