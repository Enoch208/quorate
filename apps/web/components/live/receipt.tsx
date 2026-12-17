import ArrowDown01Icon from '@hugeicons/core-free-icons/ArrowDown01Icon'
import { useState } from 'react'
import { amount } from '../../lib/games'
import type { Progress, Receipt } from '../../lib/live'
import { Icon } from '../icon'
import { Ledger } from '../receipt'

type Entries = Receipt['proofs']

function Transfers({ entries }: { entries: Entries }) {
  return (
    <div className="live-proof">
      <p className="fine">Quorate reports the wallet states. These are off-chain Fiber payment hashes.</p>
      <ol>
        {entries.map(p => (
          <li key={p.hash}>
            <strong>{p.yours ? 'Your' : 'Teammate’s'} {p.kind === 'hold' ? 'hold' : 'refund'} · {p.amount} test CKB · {p.status}</strong>
            <div className="live-states">
              {p.sender && <span>Sender · {p.sender}</span>}
              {p.receiver && <span>Receiver · {p.receiver}</span>}
              {p.fee !== null && <span>Fee · {p.fee} test CKB</span>}
            </div>
            {p.verifiedAt && <time dateTime={p.verifiedAt}>Last checked · {p.verifiedAt.slice(11, 19)} UTC</time>}
            <code>{p.hash}</code>
          </li>
        ))}
      </ol>
    </div>
  )
}

export function TeamProof({ receipt }: { receipt: Receipt }) {
  const others = receipt.proofs.filter(p => !p.yours && p.hash)
  if (!others.length) return null
  return (
    <details>
      <summary>Other team transfers ({others.length}) <Icon icon={ArrowDown01Icon} /></summary>
      <Transfers entries={others} />
    </details>
  )
}

function MyProof({ receipt, actions }: { receipt: Receipt; actions: React.ReactNode }) {
  const [open, setOpen] = useState(true)
  const mine = receipt.proofs.filter(p => p.yours && p.hash)
  if (!mine.length) return actions
  return (
    <>
      <button type="button" className="plain live-toggle" aria-expanded={open} aria-controls="my-transfers" onClick={() => setOpen(!open)}>
        See my {mine.length} {mine.length === 1 ? 'transfer' : 'transfers'} <Icon icon={ArrowDown01Icon} />
      </button>
      {actions}
      <div id="my-transfers" hidden={!open}><Transfers entries={mine} /></div>
    </>
  )
}

type Lines = [string, bigint][]

function Personal({ receipt }: { receipt: Receipt }) {
  const holds = receipt.proofs.filter(p => p.yours && p.kind === 'hold')
  const cleared = holds.length > 1 && holds.every(p => p.status === 'Paid' || p.status === 'Released')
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
      {cleared && <p className="fine">{holds.length} holds · {receipt.paid} collected · {receipt.released} released</p>}
      <Ledger rows={rows} />
    </>
  )
}

export function Result({ game, receipt, actions }: { game: Progress; receipt?: Receipt; actions: React.ReactNode }) {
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
      {receipt ? <MyProof key={receipt.id} receipt={receipt} actions={actions} /> : actions}
      <h2>Team payments · test CKB</h2>
      <Ledger rows={rows} />
      {game.pending > 0 && <p>Still checking {game.pending} {game.pending === 1 ? 'hold' : 'holds'}.</p>}
      {(!game.checked || game.complete) && <p className="fine">{game.checked ? <>Last verified on Fiber at <time dateTime={game.checked}>
        {game.checked.slice(11, 19)} UTC</time>.</> : 'No payments verified yet.'} Released holds were never charged.</p>}
      {receipt && <TeamProof receipt={receipt} />}
    </>
  )
}
