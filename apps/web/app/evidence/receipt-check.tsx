'use client'

import { display, game, paidGame, quoted, waiting } from '@quorate/domain'
import CheckmarkCircle02Icon from '@hugeicons/core-free-icons/CheckmarkCircle02Icon'
import DocumentValidationIcon from '@hugeicons/core-free-icons/DocumentValidationIcon'
import Download02Icon from '@hugeicons/core-free-icons/Download02Icon'
import { useRef, useState } from 'react'
import { Disclosure } from '../../components/disclosure'
import { Icon } from '../../components/icon'
import { Ledger } from '../../components/receipt'
import { amount } from '../../lib/games'
import { checkReceipt, type RecordedGame } from '../../lib/receipt-check'
import { session } from './runs'

type Report = Awaited<ReturnType<typeof checkReceipt>>
type Receipt = 'ready' | 'checking' | 'failed' | Report

const recordings = {
  A: {
    label: 'Booked',
    detail: `Ten players paid ${display(game.share)}\u00a0test\u00a0CKB each. The venue released the rest without charge. This recording ends at booking. F19 used a different wallet for the tenth player.`,
    collected: quoted.collected, released: quoted.released, repaid: 0n,
  },
  A0: {
    label: 'Unfilled',
    detail: 'Only seven of nine could afford the split. All holds were released. Nobody paid.',
    collected: waiting.collected, released: waiting.released, repaid: 0n,
  },
  B: {
    label: 'Late pair',
    detail: `Two players joined together after booking. Each of the first eight received ${display(paidGame.credit)}\u00a0test\u00a0CKB back.`,
    collected: paidGame.gross, released: 0n, repaid: paidGame.returned,
  },
}

const columns = [
  ['before', 'Opening'], ['paid', 'Paid'], ['released', 'Released'],
  ['repaid', 'Refunded'], ['after', 'Closing'], ['net', 'Final cost'],
] as const

function WalletBreakdown({ report, selected }: { report: Report; selected: RecordedGame }) {
  const auditDate = new Date(report.auditedAt).toLocaleDateString('en-GB', { dateStyle: 'long', timeZone: 'UTC' })
  return (
    <div className="receipt-breakdown">
      <Disclosure title={`Player balances (${report.players.length})`}>
        <table>
          <caption>Amounts in test CKB. Only payments and refunds changed the balances. Released holds cost nothing.</caption>
          <thead>
            <tr>
              <th scope="col">Wallet</th>
              {columns.map(([key, label]) => <th scope="col" key={key}>{label}</th>)}
            </tr>
          </thead>
          <tbody>
            {report.players.map(player => (
              <tr key={player.id}>
                <th scope="row">{player.id}</th>
                {columns.map(([key, label]) => (
                  <td key={key}><span aria-hidden="true">{label}</span>{player[key]}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </Disclosure>
      <Disclosure title="How the check works">
        <p>
          On <time dateTime={report.auditedAt}>{auditDate}</time>, Quorate checked each transfer against
          both wallets for run {report.run}. Your browser verified Quorate’s signature on that report
          and matched the receipt file to its SHA-256 checksum.
        </p>
        <p>
          The check compared sender and recipient states across {report.observations} observations, looked for
          missing or duplicate transfers and matched each player’s final balance against the venue’s records.
        </p>
        <p>Receipt file checksum (SHA-256)</p>
        <code>{report.digest}</code>
        <a className="text-link" href={`/evidence-data/${selected}.audit.json`} download>
          <Icon icon={Download02Icon} />Download signed report
        </a>
      </Disclosure>
    </div>
  )
}

export function ReceiptCheck({ initial }: { initial: RecordedGame }) {
  const [selected, setSelected] = useState<RecordedGame>(initial)
  const [receipt, setReceipt] = useState<Receipt>('ready')
  const request = useRef(0)
  const recording = recordings[selected]
  const report = typeof receipt === 'object' ? receipt : undefined
  const checking = receipt === 'checking'

  function choose(id: RecordedGame) {
    request.current++
    setSelected(id)
    setReceipt('ready')
    const url = new URL(window.location.href)
    url.searchParams.set('recording', id)
    window.history.replaceState(null, '', url)
  }

  async function verify() {
    if (checking) return
    const current = ++request.current
    setReceipt('checking')
    try {
      const result = await checkReceipt(selected)
      if (current === request.current) setReceipt(result)
    } catch {
      if (current === request.current) setReceipt('failed')
    }
  }

  return (
    <section className="receipt-check" id="check-receipt" aria-labelledby="receipt-title">
      <div className="receipt-body">
        <div className="receipt-controls">
          <h2 id="receipt-title">Verify a signed team recording</h2>
          <div className="receipt-origin">Recording {selected} · Team wallets · <time dateTime={session.isoDate}>{session.date}</time></div>
          <fieldset className="options" aria-label="Recorded game">
            {(['A', 'A0', 'B'] as const).map(id => (
              <label key={id}>
                <input type="radio" name="recording" value={id} checked={id === selected} onChange={() => choose(id)} />
                {id}<span>{recordings[id].label}</span>
              </label>
            ))}
          </fieldset>
          <p>{recording.detail}</p>
          <div className="receipt-actions">
            <button type="button" className="pill" aria-disabled={checking} onClick={verify}>
              <Icon icon={DocumentValidationIcon} />
              {checking ? 'Checking…' : report ? 'Check again' : receipt === 'failed' ? 'Try again' : 'Verify recording'}
            </button>
            <a className="text-link" href={`/evidence-data/${selected}.json`} download>
              <Icon icon={Download02Icon} />Download JSON
            </a>
          </div>
          <div className="receipt-status" role="status">
            {checking && 'Checking the recorded transfers and balances…'}
            {report && <><Icon icon={CheckmarkCircle02Icon} />Signature verified. Balances match across {report.transfers} transfers.</>}
          </div>
          {receipt === 'failed' && <p role="alert">Couldn’t verify this record. Try again or use the offline check.</p>}
        </div>
        <div className="receipt-totals">
          <h3>{report ? 'Checked totals' : 'Expected totals'} <span>test CKB</span></h3>
          <Ledger rows={[
            ['Released without charge', report ? amount(report.released) : recording.released],
            ['Collected', report ? amount(report.collected) : recording.collected],
            ['Paid back to players', report ? amount(report.repaid) : recording.repaid],
            ['Venue kept', report ? amount(report.retained) : recording.collected - recording.repaid],
          ]} />
        </div>
      </div>
      {report && <WalletBreakdown report={report} selected={selected} />}
      <div className="receipt-method">
        <p>Your live receipt stays on the live site. This check verifies the team’s signature and balances without querying live Fiber wallets.</p>
        <a className="text-link" download href="/evidence-data/Quorate-check.zip">
          <Icon icon={Download02Icon} />Offline check (ZIP)
        </a>
      </div>
    </section>
  )
}
