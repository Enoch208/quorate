import Clock01Icon from '@hugeicons/core-free-icons/Clock01Icon'
import Invoice01Icon from '@hugeicons/core-free-icons/Invoice01Icon'
import ReceiptTextIcon from '@hugeicons/core-free-icons/ReceiptTextIcon'
import { exactShare } from '../../lib/price'
import type { LiveGame } from '../../lib/testnet'
import { Fixture } from '../fixture'
import { Icon } from '../icon'
import type { Submit } from './client'
import { Admission } from './admission'
import { CalendarCheck } from './calendar'
import { Replacement } from './replacement'
import { PracticeLineup } from './practice-lineup'
import { Decisions } from './decision'
import { CombinePanel } from './combine'
import { stage, tiers } from './list'
import { Share } from './share'
import { Statement } from './statement'
import { CalendarBlock, calendarLabel, calendarStatus, kickOff, localTime, SlotDetails } from './venue'
import { type ApprovalWallet, deviceNotice, phoneNotice, useElapsed } from './wallet'

const context = {
  open: 'Only verified holds count towards the booking.',
  settling: 'Fiber is checking each share. The venue has not confirmed the reservation yet.',
  funded: 'Shares have been collected. The venue needs to accept or decline the reservation.',
  booked: 'The venue confirmed this internal test reservation.',
  admitting: 'Fiber is checking the new payments. The original booking remains in place.',
  'admission-funded': 'The venue needs to approve the new places. The original booking remains in place.',
  recovering: 'Fiber is checking the payments and any money to return. Check your receipt before trying again.',
  unfilled: 'Too few verified holds covered the same share. Check each hold for its release status.',
  cancelled: 'This game was cancelled. Check your receipt for releases or outstanding refunds.',
  rejected: 'The venue declined the reservation. Players who paid can check their refund status.',
} satisfies Record<LiveGame['state'], string>

type Props = {
  actor: string
  judge?: true
  game: LiveGame
  checking: boolean
  wallet?: ApprovalWallet
  phoneOrigin?: string
  practiceDesk: boolean
  busy: boolean
  blocked: boolean
  stale: boolean
  submit: Submit
}

function judgeStep(game: LiveGame, actor: string) {
  if (game.state === 'funded') return actor === 'V' ? 'Review the collection below and confirm the practice reservation.' :
    'Switch to V to review the collection and confirm the practice reservation.'
  if (game.state !== 'open') return
  if (game.inventory?.status === 'pending') return actor === 'V' ? 'Reserve this practice slot using the reference below. No real pitch will be booked.' :
    'Switch to V to reserve the slot on the practice calendar.'
  if (game.pendingCount) return 'Wait for Fiber to verify the pending holds before closing joining.'
  if (game.count === 10) return actor === 'P01' ? 'All ten limits are held. Close joining to collect the agreed shares.' :
    'All ten limits are held. Switch to P01 to close joining.'
  if (game.count === 9 && !game.price) return actor === 'P10' ? 'Nine players cannot cover an equal split. Choose your limit to give all ten a place.' :
    'Switch to P10 to choose your limit. Closing now without the tenth player releases all holds.'
  if (game.practiceLineup) return 'Review the nine prepared players and approve their limits together.'
  if (game.count === 0 && actor !== 'P01') return 'Switch to P01 to review the nine prepared players.'
}

export function TestnetGame({ game, actor, judge, checking, wallet, phoneOrigin, practiceDesk, ...controls }: Props) {
  const phone = wallet?.kind === 'phone'
  const venue = actor === 'V'
  const open = game.state === 'open'
  const roster = game.state === 'booked' || game.state === 'admitting' || game.state === 'admission-funded'
  const share = game.captain && (open || (game.state === 'booked' && game.nextPrice))
  const waiting = game.inventory?.status === 'pending'
  const forming = game.combine?.phase === 'forming' || game.combine?.phase === 'voting'
  const review = game.inventory?.review?.status === 'checking'
  const elapsed = useElapsed(!review && (waiting || game.inventory?.status === 'leased') ? game.inventory?.expiresAt : undefined)
  const decisions = <Decisions game={game} judge={judge} wallet={wallet} {...controls} blocked={controls.blocked || elapsed} />
  const request = wallet && !elapsed && !controls.stale && game.walletRequest
  const title = review ? venue ? 'Verify the reservation' : 'Waiting for the venue'
    : elapsed ? 'Calendar hold expired' : forming ? 'Two groups, one game'
    : waiting ? venue ? 'Block the slot' : 'Waiting for the venue'
    : request ? checking ? 'Checking wallet' : 'Wallet approval'
    : venue ? stage[game.state] : game.status !== 'Not joined' ? game.status : game.captain ? 'Manage the game'
    : open && game.canJoin ? 'Join the game' : stage[game.state]
  const explanation = elapsed ? 'Check your receipt for releases and refunds before trying again.'
    : forming ? 'Both captains must agree on the full roster before anyone can reserve a share.'
    : game.canClaim ? 'Request your refund from the venue’s wallet.'
    : phone && wallet.device && game.owed !== '0.00' ? 'Return to your original wallet tab and keep it visible. Check this receipt again after both wallets confirm the refund.'
    : open && game.exactEight && game.canJoin ? 'You can leave before the captain closes joining or the deadline passes.'
    : request && game.limit ? `Check the ${request.amount} test CKB request against your ${game.limit} test CKB limit.`
    : calendarStatus(game, venue) ?? context[game.state]
  return (
    <>
      <div className="booking-layout">
        <Fixture mode="Fiber testnet" status={game.inventory ? calendarLabel(game) : stage[game.state]} venue={game.venue} when={kickOff(game)}
          total={game.total} deadline={open ? localTime(game, game.deadline) : undefined} count={game.count} capacity={tiers(game)[0].size}
          state={open ? 'held' : roster ? 'booked' : game.state === 'funded' ? 'paid' : 'interested'}>
          <SlotDetails slot={game} />
          <CalendarBlock game={game} />
          {(game.price || game.exactEight) && (
            <div className="booking-summary">
              <span><Icon icon={Invoice01Icon} />{game.exactEight ? 'Fixed share' : open ? 'Possible share' : 'Share per player'}</span>
              <b>{game.exactEight ? exactShare : game.price} test CKB</b>
            </div>
          )}
          {game.pendingCount > 0 && <div className="booking-summary"><span><Icon icon={Clock01Icon} />Pending</span><b>{game.pendingCount}</b></div>}
          {game.reference && <div className="booking-summary"><span><Icon icon={ReceiptTextIcon} />Reference</span><b>{game.reference}</b></div>}
        </Fixture>
        <section className="booking-content">
          <h2 aria-live="polite">{title}</h2>
          <p>{judge && !elapsed ? judgeStep(game, actor) ?? explanation : explanation}</p>
          {game.warning && <p role="alert" className="fiber-warning">{game.warning}</p>}
          {phone && <p className="fine fiber-phone-note">{wallet.device ? deviceNotice : phoneNotice}
            {wallet.device && wallet.origin && <>{' '}<a className="text-link" href={wallet.origin} target="_blank" rel="noopener noreferrer">Use my browser wallet</a></>}
          </p>}
          {phoneOrigin && (actor === 'P01' || venue) && <Share key={phoneOrigin} id={game.id} phoneOrigin={phoneOrigin} />}
          {share && !phone && !judge && <Share id={game.id} mac={!!phoneOrigin} />}
          {practiceDesk && !phone && actor === 'P01' && <PracticeLineup game={game} {...controls} />}
          <CombinePanel game={game} {...controls} />
          {review && venue && <CalendarCheck game={game} disabled={controls.busy || controls.stale} submit={controls.submit} />}
          {!game.canClaim && decisions}
          <Replacement game={game} wallet={wallet} {...controls} />
          <Admission key={game.id + actor} game={game} busy={controls.busy} stale={controls.stale} submit={controls.submit} />
          <Statement venue={venue} game={game}>{game.canClaim && decisions}</Statement>
        </section>
      </div>
      {!judge && <p className="fine fiber-note">
        {!phone && (wallet ? 'You approve each outgoing payment in your local wallet. ' : 'Quorate operates this test wallet. ')}
        Test CKB has no cash value. {game.inventory?.practice ? 'This game uses a practice calendar.' :
          game.inventory ? 'The venue operator manages the calendar manually. No commercial payment is made.' : 'This reservation is for an internal test.'}
      </p>}
      {!phone && <p className="fine fiber-note">{practiceDesk
        ? 'Switch roles to test this booking. Changing roles never approves a payment.'
        : 'To change roles, disconnect and enter the other profile’s code on this invitation.'}</p>}
    </>
  )
}
