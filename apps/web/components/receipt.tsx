import { display, game, join, paidGame, waiting } from '@quorate/domain'
import CheckmarkCircle02Icon from '@hugeicons/core-free-icons/CheckmarkCircle02Icon'
import Clock01Icon from '@hugeicons/core-free-icons/Clock01Icon'
import RefreshCcwIcon from '@hugeicons/core-free-icons/RefreshCcwIcon'
import { Icon } from './icon'
import { price } from './brand'

export type Stage = 'invite' | 'closed' | 'booked' | 'returns' | 'due' | 'received'

export function Ledger({ rows }: { rows: [string, bigint][] }) {
  return (
    <dl className="ledger">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{display(value)}</dd>
        </div>
      ))}
    </dl>
  )
}

export function Receipt({ stage, limit }: { stage: Stage; limit: bigint }) {
  const booking = join(limit)
  const { before, credit, gross, returned } = paidGame
  const paid = stage === 'received'
  const closed = stage === 'closed'
  const booked = stage === 'booked'
  const record = closed ? 'F05' : booked ? 'F19' : 'F07'
  const message = closed
    ? `With nine players, the pitch would have cost ${display(waiting.options[1].share)} test CKB each. That was above two players’ limits, so nobody paid.`
    : booked
      ? `All ten players paid ${price} test CKB each in this demo. No venue was contacted.`
      : paid
        ? `The demo shows the venue’s payment to your wallet. Your final cost is ${price} test CKB.`
        : `Two more players joined. Your share fell automatically from ${display(before.share)} to ${price} test CKB. The venue still owes you the difference.`
  return (
    <>
      <div className="result">
        <Icon icon={closed ? RefreshCcwIcon : stage === 'due' ? Clock01Icon : CheckmarkCircle02Icon} />
        <div>{message}</div>
      </div>
      {closed ? (
        <Ledger
          rows={[
            ['Total held for the team', waiting.reserved],
            ['Released without charge', waiting.released],
            ['Venue received', waiting.collected],
          ]}
        />
      ) : booked ? (
        <Ledger
          rows={[
            ['Your limit', limit],
            ['Released from your limit', limit - game.share],
            ['Total held for the team', booking.reserved],
            ['Total released for the team', booking.released],
            ['Venue received', booking.collected],
            ['Your share', game.share],
          ]}
        />
      ) : (
        <Ledger
          rows={[
            ['You originally paid', before.share],
            ['Your new share', game.share],
            ['Total paid by all ten', gross],
            [paid ? 'Refunded to the first eight' : 'Owed to the first eight', returned],
            [paid ? 'Venue kept' : 'Venue will keep', gross - returned],
            [paid ? 'You received' : 'Owed to you', credit],
          ]}
        />
      )}
      {booked && limit > game.share && <p className="fine">The unused {display(limit - game.share)} test CKB was never charged.</p>}
      {closed && <p className="fine">Joining as the tenth player brings the price down to {price} test CKB each.</p>}
      {stage === 'due' && <p className="fine">In a shared demo, choose “Simulate receiving” on your receipt. In a private Fiber game, claim your refund and keep your wallet online. Live practice claims refunds automatically for all ten team wallets.</p>}
      <a className="plain" href={`/evidence#${record}`}>
        Compare Fiber run {record}{booked && ` at a ${price} limit`}
      </a>
    </>
  )
}
