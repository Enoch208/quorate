'use client'

import { display, game, paidGame } from '@quorate/domain'
import Download02Icon from '@hugeicons/core-free-icons/Download02Icon'
import PlayCircleIcon from '@hugeicons/core-free-icons/PlayCircleIcon'
import RefreshCcwIcon from '@hugeicons/core-free-icons/RefreshCcwIcon'
import { useEffect, useState } from 'react'
import { Disclosure } from '../../../components/disclosure'
import { Icon } from '../../../components/icon'
import { Ledger } from '../../../components/receipt'
import { amount } from '../../../lib/games'
import type { Fault, Recovery } from '../../../lib/recovery'

const labels = {
  'three-refunds': 'Refunds',
  'lost-reply': 'Lost reply',
  'before-collection': 'Collection',
}
const share = display(game.share)
const credit = display(paidGame.credit)
const scenarios = {
  'three-refunds': {
    cause: `Two late players cut everyone’s share to ${share}. The worker stopped after three of eight refunds.`,
    paused: `Five players are still owed ${credit} each. The first three have already been paid back.`,
    recovered: 'The worker paid only the five remaining players. Each of the eight received one refund.',
  },
  'lost-reply': {
    cause: 'The first wallet paid the venue. The worker stopped before it could record the reply.',
    paused: `One wallet paid ${share}. The ledger shows no payments yet. Retrying could charge that player twice.`,
    recovered: 'The worker checked the original payment, recorded it once and collected the other nine shares.',
  },
  'before-collection': {
    cause: `All ten players agreed to ${share} each. The worker stopped after joining closed, before collecting the first share.`,
    paused: 'All ten shares are on hold. Nobody has paid yet.',
    recovered: 'The worker checked the original holds and collected one share per player.',
  },
}

const duration = (ms: number) => ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(2)} s`

export function Replay({ summary }: { summary: Recovery }) {
  const [ready, setReady] = useState(false)
  useEffect(() => setReady(true), [])
  const [picked, setPicked] = useState<Fault>('three-refunds')
  const [resumed, setResumed] = useState(false)
  const group = summary.groups.find(g => g.fault === picked)
  if (!group) throw new Error('Recovery recording unavailable.')
  const { sample } = group
  const { checkpoint, final } = sample
  const scenario = scenarios[picked]
  const balance = amount(resumed ? final.retained : checkpoint.balance)
  const returned = resumed ? amount(final.returned) : BigInt(checkpoint.refunds) * paidGame.credit
  const recorded = resumed ? final.transfers : checkpoint.recorded
  const transfers = resumed ? final.transfers : checkpoint.walletTransfers
  const remaining = resumed ? `Each player’s final cost is ${share}\u00a0test\u00a0CKB. No refund remains due.`
    : picked === 'three-refunds' ? `${checkpoint.due}\u00a0test\u00a0CKB still due to ${checkpoint.outstanding} players.`
    : picked === 'lost-reply' ? 'One payment needs checking before collection can finish.'
    : 'The venue is waiting for all ten payments.'

  return (
    <>
      <section className="receipt-check" aria-labelledby="checkpoint">
        <div className="receipt-body">
          <div className="receipt-controls">
            <h2 id="checkpoint">What we interrupted</h2>
            <div className="receipt-origin">Simulation · Run <code>{sample.run}</code></div>
            <fieldset className="options" aria-label="Interruption" disabled={!ready}>
              {summary.groups.map(({ fault }) => (
                <label key={fault}>
                  <input type="radio" name="fault" checked={fault === picked}
                    onChange={() => { setPicked(fault); setResumed(false) }} />
                  {labels[fault]}
                </label>
              ))}
            </fieldset>
            <p>{scenario.cause}</p>
            <div className="receipt-actions">
              <button type="button" className="pill" disabled={!ready} onClick={() => setResumed(!resumed)}>
                <Icon icon={resumed ? RefreshCcwIcon : PlayCircleIcon} />
                {!ready ? 'Loading replay…' : resumed ? 'Back to interruption' : 'Resume replay'}
              </button>
            </div>
          </div>
          <div className="receipt-totals" aria-live="polite" aria-atomic="true">
            <h3>Venue balance <span>test CKB</span></h3>
            <Ledger rows={[
              ['Collected', balance + returned],
              ['Paid back', returned],
              [resumed ? 'After restart' : 'At interruption', balance],
            ]} />
            <div className="recovery-state" data-pending={!resumed}>
              <h3>{resumed ? 'Reconciled' : 'Still unresolved'}</h3>
              <p>{remaining}</p>
            </div>
          </div>
        </div>
        <div className="wallet-check">
          <div><h3>Player wallets</h3><p>{resumed ? scenario.recovered : scenario.paused}</p></div>
          <dl>
            <div><dt>Wallet transfers</dt><dd>{transfers}</dd></div>
            <div><dt>Payments recorded</dt><dd>{recorded}</dd></div>
          </dl>
        </div>
        <div className="receipt-breakdown">
          <Disclosure title="How we checked this game">
            <p>We stopped the payment worker and restarted it against the same PostgreSQL database. The simulated wallets stayed online. The test checked the original payment IDs, every wallet transfer and each player’s final cost of {share}&nbsp;test&nbsp;CKB.</p>
            <p>Recovery took {duration(sample.recoveryMs)} in this run. Collection can take a minute to resume while the previous worker’s lock expires. The replay skips the wait.</p>
            <p>Each payment step counts as a transfer. A player’s limit can cover several steps. <a className="text-link" href="/evidence#F19">See how holds work</a></p>
          </Disclosure>
        </div>
      </section>
      <section aria-labelledby="recovery-results">
        <h2 id="recovery-results">{summary.verified} local restarts verified</h2>
        <p className="evidence-note">Checked <time dateTime={summary.verifiedAt}>{summary.verifiedAt.slice(0, 16).replace('T', ' ')} UTC</time> · Build <code>{summary.revision.slice(0, 7)}</code></p>
        <div className="recovery-runs">
          {summary.groups.map(g => (
            <div key={g.fault}>
              <strong>{labels[g.fault]}</strong><span>{g.count} runs</span>
              <span>{duration(g.min)} – {duration(g.max)}</span>
            </div>
          ))}
        </div>
        <p className="evidence-note">Times include restarting the worker and checking the balances. These local tests measure recovery with simulated wallets. <a href="/evidence#F11" className="text-link">See the separate Fiber testnet result</a></p>
        <a className="text-link" download href="/evidence-data/recovery.json"><Icon icon={Download02Icon} />Download run data (JSON)</a>
      </section>
    </>
  )
}
