import { display, game, join, paidGame, waiting } from '@quorate/domain'
import { Check, Clock3, RotateCcw } from 'lucide-react'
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
  const message = closed
    ? 'No equal split worked. All holds were released before collection.'
    : booked
      ? 'All ten players paid the same share. The venue confirmed the pitch.'
      : paid
        ? `Your return arrived. Your final cost is ${price} test CKB.`
        : 'Two more joined. Each of the eight original players is due money back.'
  return (
    <>
      <div className="result">
        {closed ? <RotateCcw /> : stage === 'due' ? <Clock3 /> : <Check />}
        <div>{message}</div>
      </div>
      {closed ? (
        <Ledger
          rows={[
            ['Group amount reserved', waiting.reserved],
            ['Released before collection', waiting.released],
            ['Venue received', waiting.collected],
          ]}
        />
      ) : booked ? (
        <Ledger
          rows={[
            ['Your private limit', limit],
            ['Unused part of your limit', limit - game.share],
            ['Group amount reserved', booking.reserved],
            ['Group amount released', booking.released],
            ['Venue received', booking.collected],
            ['Your share', game.share],
          ]}
        />
      ) : (
        <Ledger
          rows={[
            ['Your original payment', before.share],
            ['Your new share', game.share],
            ['Total collected', gross],
            [paid ? 'Returned to all eight' : 'Owed to all eight', returned],
            ['Venue net after returns', gross - returned],
            [paid ? 'You received' : 'Still owed to you', credit],
          ]}
        />
      )}
      {booked && <p className="fine">Unused amounts were released before collection. No repayment was needed.</p>}
      {stage === 'due' && <p className="fine">Your wallet hasn’t received the difference yet.</p>}
    </>
  )
}
