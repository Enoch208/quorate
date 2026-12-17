import { display, football } from '@quorate/domain'
import { useState } from 'react'
import { amount } from '../../lib/games'
import type { Play, Progress, Receipt } from '../../lib/live'
import { Arrow } from '../brand'
import { Fixture } from '../fixture'
import { kickOff } from '../testnet/venue'
import { Result, TeamProof } from './receipt'

const [ten, nine, eight] = football.map(rate => display(rate.share))

type Control = { disabled: boolean; play: (input: Play) => void }

function Limit({ receipt, disabled, play }: Control & { receipt: Receipt }) {
  const [limit, choose] = useState(ten)
  const steps = football.filter(rate => rate.share <= amount(limit)).length
  return (
    <form onSubmit={event => {
      event.preventDefault()
      if (!disabled) play({ action: 'join', id: receipt.id, version: receipt.version, limit })
    }}>
      <fieldset disabled={disabled}>
        <legend>Your maximum · test CKB</legend>
        <div className="options">
          {football.map(({ size, share }) => (
            <label key={size}>
              <input type="radio" name="limit" value={display(share)} checked={limit === display(share)}
                onChange={event => choose(event.target.value)} />
              <b>{display(share)}</b><span>{size}{size < football[0].size && '+'} players</span>
            </label>
          ))}
        </div>
      </fieldset>
      <p className="fine" aria-live="polite">The team-run wallet reserves {limit} in {steps} {steps === 1 ? 'hold' : 'holds'}.
        With ten players, the venue collects {ten} each and releases {display(amount(limit) - football[0].share)} without charge.
        We then cancel the practice booking and refund everyone.</p>
      <div className="actions">
        <button type="submit" className="pill" disabled={disabled}>Join for up to {limit} test CKB <Arrow /></button>
      </div>
    </form>
  )
}

export function headline(g: Progress, receipt?: Receipt) {
  if (g.complete) {
    if (g.booked && g.refundCount === 10) return 'Practice game cancelled: everyone got their money back'
    return g.paidCount ? 'Game off. Payments returned.' : 'The game is off. Nobody paid.'
  }
  if (g.state === 'cancelled' || g.state === 'rejected' || g.state === 'unfilled')
    return g.paidCount ? `${g.refundCount} of ${g.paidCount} refunds verified` : 'Releasing the holds'
  if (g.issue) return 'Checking the game'
  if (g.state === 'recovering') return 'Checking the final payments'
  if (g.booked) return 'Pitch booked'
  if (g.state === 'funded') return 'The venue has been paid'
  if (g.players === 10) return g.state === 'open' ? 'Ten limits verified' : 'Collecting ten shares'
  if (receipt?.limit) return 'Checking your hold'
  if (receipt?.canJoin) return 'Set your limit'
  if (g.players === 9) return 'Waiting for the tenth player'
  return g.reserved ? 'Nine teammates are joining' : 'The captain has published the game'
}

function Story({ game: g, receipt }: { game: Progress; receipt?: Receipt }) {
  const before = `Only ${g.high} of the nine teammates could pay ${nine} test CKB.`
  const joined = receipt ? 'With you' : 'With the tenth player'
  if (g.booked) return <p>{before} {joined}, all ten paid {ten} each.
    The venue collected {g.collected} test CKB and confirmed the practice booking.
    {' '}{g.complete ? 'Each player received a separate refund.' : g.state === 'booked' ?
      'The venue will now cancel the booking.' : 'The venue cancelled it.'}</p>
  if (g.state !== 'open' && !['settling', 'funded'].includes(g.state))
    return <p>The booking didn’t go ahead. {g.complete ? 'All holds are clear.' :
      'We’re checking each hold and any refunds. Only verified amounts count below.'}</p>
  if (!g.reserved) return <p>The captain has asked the venue to reserve the practice pitch for {g.slot.total} test CKB.</p>
  if (g.players === 10) return <p>{before} {joined}, all ten limits cover {ten} each.</p>
  return (
    <>
      <p>The captain reserved the pitch for {g.slot.total} test CKB.
        {g.high + g.low === 9 && <> Of the nine teammates, {g.high} set a limit of {eight} and {g.low} chose {ten}.</>}</p>
      {g.players === 9 ? <p>With nine, the share is {nine}. Only {g.high} can afford it.
        {' '}{receipt ? 'With you' : 'With ten'}, it drops to {ten} each.</p> :
        <p>Fiber has verified {g.players} of 9 limits. Nobody pays until enough players can cover the pitch.</p>}
    </>
  )
}

type Props = Control & { game: Progress; receipt?: Receipt; notice: React.ReactNode; actions: React.ReactNode }

export function LiveGame({ game, receipt, disabled, play, notice, actions }: Props) {
  const { slot, state, complete } = game
  const deadline = new Date(slot.deadline).toLocaleTimeString('en-GB', {
    timeZone: slot.inventory?.timeZone, hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
  })
  const choosing = receipt?.canJoin && !game.issue
  return (
    <div className="booking live-game">
      <div role="status">
        <h1 tabIndex={-1}>{headline(game, receipt)}</h1>
        {game.issue && <p className="live-problem">{game.issue}</p>}
        {game.checked && !choosing && !complete && <p className="fine">Last wallet check · {game.checked.slice(11, 19)} UTC</p>}
        {notice}
      </div>
      <div className="booking-layout">
        <Fixture mode="Fiber testnet" venue={slot.venue} when={kickOff(slot)} total={slot.total}
          status="Practice" deadline={state === 'open' ? deadline : undefined}
          count={complete && game.booked ? game.refundCount : game.players}
          state={complete && game.booked ? 'refunded' : state === 'open' ? 'held' : 'joined'} />
        <section className="booking-content" aria-label="Game progress">
          <div className="live-story" role="status"><Story game={game} receipt={receipt} /></div>
          {choosing ? (
            <>
              <Limit receipt={receipt} disabled={disabled} play={play} />
              {game.checked && <p className="fine">Nine limits verified on Fiber at {game.checked.slice(11, 19)} UTC.</p>}
              <TeamProof receipt={receipt} />
            </>
          ) : <Result game={game} receipt={receipt} actions={actions} />}
        </section>
      </div>
    </div>
  )
}
