import ArrowRight01Icon from '@hugeicons/core-free-icons/ArrowRight01Icon'
import FootballPitchIcon from '@hugeicons/core-free-icons/FootballPitchIcon'
import Link02Icon from '@hugeicons/core-free-icons/Link02Icon'
import { display } from '@quorate/domain'
import { exactEightRates, priceSchedule, reducedShare, reducedTotal } from '../../lib/price'
import type { LiveGame, Slot, TestnetView } from '../../lib/testnet'
import { Arrow } from '../brand'
import { Fixture } from '../fixture'
import { Icon } from '../icon'
import type { Submit } from './client'
import { OperatorOffer } from './offer'
import { calendarLabel, kickOff, localTime, SlotDetails } from './venue'

export const stage = {
  open: 'Invitation',
  settling: 'Collecting shares',
  funded: 'Awaiting venue',
  booked: 'Pitch booked',
  admitting: 'Adding players',
  'admission-funded': 'Awaiting venue',
  recovering: 'Reconciling payments',
  unfilled: 'No booking',
  cancelled: 'Cancelled',
  rejected: 'Venue declined',
} satisfies Record<LiveGame['state'], string>

export function tiers(slot: Slot) {
  return (slot.exactEight ? exactEightRates : priceSchedule(slot.total)).map(rate => ({
    size: rate.size,
    share: display(rate.share),
  }))
}

type Controls = { submit: Submit; busy: boolean }

function Publish({ slot, submit, busy, offer, scheduled, judge }: Controls & { slot: Slot; offer?: string; scheduled?: string; judge?: true }) {
  return (
    <div className="booking-layout">
      <Fixture mode="Fiber testnet" count={0} capacity={tiers(slot)[0].size} state="interested" venue={slot.venue} status={calendarLabel(slot)}
        when={kickOff(slot)} total={slot.total} deadline={localTime(slot, slot.deadline)}>
        <SlotDetails slot={slot} />
      </Fixture>
      <section className="booking-content">
        <h2><Icon icon={FootballPitchIcon} />{judge ? 'Start a practice game' : 'Invite your team'}</h2>
        <p>{judge ? 'Publish as captain P01. Switch to venue V to reserve the practice slot, then return to P01 to approve nine players. You’ll choose your own limit as P10.' :
          slot.exactEight ? 'Invite eight players at a fixed price. Each approves one hold. You only pay if you join as a player.' :
          slot.reduction ? `The venue reduced the total from ${slot.reduction.prior} to ${slot.total} test CKB. All ten players must approve ${reducedShare} test CKB each.` :
          'Share the venue’s slot with players who have a test profile. Each player sets a private limit.'}</p>
        {scheduled && <p className="fine">Publishing now locks in {slot.total} test CKB. If this slot stays available until {localTime(slot, scheduled)}, the price drops to {reducedTotal} test CKB for ten players.</p>}
        <div className="statement-heading"><h3>Price per player</h3>test CKB</div>
        <dl className="fiber-prices">
          {tiers(slot).map(rate => <div key={rate.size}><dt>{rate.size} players</dt><dd>{rate.share}</dd></div>)}
        </dl>
        <p className="fine">{judge ? 'Keep this browser connected until you finish. Publishing counts towards today’s game limit.' : slot.inventory ?
          'Publishing creates a link. Before anyone can join, the venue operator must block this slot on the calendar.' :
          'Publishing creates a link. You can then join as a player. The venue must confirm the booking.'}</p>
        {(offer || slot.exactEight) && !slot.inventory?.practice && <p className="fine">The venue manages the calendar manually. No commercial payment is made.</p>}
        <div className="actions">
          <button type="button" className="pill" disabled={busy} onClick={() => submit(offer ? { action: 'publish', offer } : { action: 'create' })}>
            Publish testnet invitation <Arrow />
          </button>
        </div>
      </section>
    </div>
  )
}

export function TestnetList({ view, submit, busy }: Controls & { view: TestnetView }) {
  const operator = view.operatorDesk && view.actor === 'V'
  const offer = view.offer
  const slot = view.canCreate && (!view.operatorDesk || (view.actor === 'P01' && offer)) && view.slot
  return (
    <>
      {operator && <OperatorOffer view={view} submit={submit} busy={busy} />}
      {slot && <Publish slot={slot} submit={submit} busy={busy} offer={offer} scheduled={view.reduceAt} judge={view.judge} />}
      {view.games.length > 0 ? (
        <section className="records fiber-games">
          <h2>Testnet games</h2>
          <ul className="game-rows">
            {view.games.map(game => (
              <li key={game.id}>
                <a className="game-row" href={`/dashboard/testnet/${game.id}`}>
                  <span className="record-icon"><Icon icon={FootballPitchIcon} /></span>
                  <div>
                    <h3>{game.venue}</h3>
                    <time dateTime={game.startsAt}>{kickOff(game)}</time>
                    <p>{calendarLabel(game)}{game.inventory && ` · ${game.inventory.resource}`}</p>
                  </div>
                  <span className="record-amount">{game.total} test CKB total</span>
                  <span className="record-status">{stage[game.state]}</span>
                  <Icon icon={ArrowRight01Icon} className="record-next" />
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : !slot && !operator && (
        <div className="records-empty">
          <Icon icon={Link02Icon} />
          <h2>No testnet games yet</h2>
          <p>{view.judge ? (view.actor === 'P01' ? 'Check back when publishing is available.' : 'Switch to captain P01 to publish a game.') :
            view.actor === 'V' ? 'Games will appear here once a captain publishes an invitation.' :
            view.actor === 'P01' && view.operatorDesk ? 'The venue operator needs to offer a slot before you can publish an invitation.' :
            view.actor === 'P01' ? 'No slot is available to publish. Check with your test organiser.' :
              'Open the testnet invitation from your captain to join. Demo invitations use a separate workspace.'}</p>
        </div>
      )}
      {!view.judge && <p className="fine fiber-note">
        {view.wallet === 'interactive' ? 'You approve each outgoing payment in your local wallet.' :
          'Quorate operates this test wallet.'} Test CKB has no cash value. Disconnect when you’ve finished.
      </p>}
    </>
  )
}
