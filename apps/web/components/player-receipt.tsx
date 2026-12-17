import CalendarAdd01Icon from '@hugeicons/core-free-icons/CalendarAdd01Icon'
import Download02Icon from '@hugeicons/core-free-icons/Download02Icon'
import ReceiptTextIcon from '@hugeicons/core-free-icons/ReceiptTextIcon'
import { Icon } from './icon'
import { display } from '@quorate/domain'
import { useMemo } from 'react'
import { amount, type GameView, type PlayerView } from '../lib/games'
import { fixtureCalendar } from '../lib/player-calendar'
import { Disclosure } from './disclosure'
import type { PlayerControls } from './player-game'
import { Ledger } from './receipt'

type Rows = [string, bigint][]

function personalRows(me: PlayerView): Rows {
  const limit: [string, bigint] = ['Your private limit', amount(me.limit)]
  if (me.status === 'waiting') return [limit, ['Paid', 0n], ['Held for you', amount(me.held)]]
  const rows: Rows = [limit, ['Released without charge', amount(me.released)], ['Paid', amount(me.paid)]]
  if (me.status === 'released') return rows
  const paid = amount(me.paid)
  const received = amount(me.received)
  const owed = amount(me.owed)
  if (received || owed) rows.push(['Received back', received])
  rows.push(['Your current share', paid - received - owed])
  if (owed) rows.push(['Owed to you', owed])
  return rows
}

function teamRows({ ledger }: GameView): Rows {
  const collected = amount(ledger.collected)
  const refunded = amount(ledger.refunded)
  const owed = amount(ledger.owed)
  return [
    ['Collected from players', collected],
    ['Returned to players', refunded],
    ['Still owed to players', owed],
    [owed ? 'Venue will keep' : 'Venue kept', collected - refunded - owed],
  ]
}

function receiptFile(game: GameView, personal: Rows, team: Rows) {
  const venue = game.venue.replace(/[\r\n]/g, ' ').replaceAll('"', '""')
  const lines = [
    'Quorate demo receipt,test CKB',
    `"Game at ${venue}",${game.startsAt}`,
    `Game status,${game.state}`,
    ...personal.map(([label, value]) => `${label},${display(value)}`),
    ...(team.length ? ['Team totals,test CKB', ...team.map(([label, value]) => `${label},${display(value)}`)] : []),
  ]
  return `data:text/csv;charset=utf-8,${encodeURIComponent(lines.join('\r\n'))}`
}

function description(me: PlayerView) {
  if (me.status === 'waiting') return 'Your limit is on hold. You haven’t paid yet.'
  if (me.status === 'released') return 'Your hold was released in full. You weren’t charged.'
  if (amount(me.owed) > 0n) return 'Your share fell automatically. The venue owes you the difference. Simulate receiving it here or wait for the captain to simulate all refunds.'
  if (amount(me.received) > 0n) return 'The demo shows the venue’s payment to your wallet. You’ve received the difference.'
  return 'The demo collected your share and released any unused hold without charge.'
}

function CalendarLink({ venue, startsAt }: Pick<GameView, 'venue' | 'startsAt'>) {
  const file = useMemo(() => fixtureCalendar(venue, startsAt), [venue, startsAt])
  return <a className="plain" download="quorate-demo.ics" href={file}><Icon icon={CalendarAdd01Icon} />Add to calendar</a>
}

export function PlayerReceipt({ game, busy, act }: PlayerControls) {
  const { me } = game
  if (!me) {
    return (
      <>
        <p>Receipts are private. If you joined this game, open it in the same browser to see yours.</p>
        <div className="actions"><a className="pill" href={`/join/${game.id}`}>Open invitation</a></div>
      </>
    )
  }
  const personal = personalRows(me)
  const team = game.state === 'booked' ? teamRows(game) : []
  const due = amount(me.owed) > 0n
  return (
    <>
      <p role="status">
        {game.state === 'unfilled' && 'Too few players could pay the same share. '}
        {game.state === 'booked' && me.status === 'released' && 'The booked share exceeded your limit. '}
        {description(me)}
        {game.state === 'booked' && ' No venue was contacted.'}
      </p>
      <div className="statement-heading"><h2><Icon icon={ReceiptTextIcon} />Your receipt</h2><span>test CKB</span></div>
      <Ledger rows={personal} />
      <div className="actions">
        {due && (
          <button className="pill" type="button" disabled={busy} onClick={() => act({ action: 'receive' })}>
            {busy ? 'Updating…' : `Simulate receiving ${me.owed} test CKB`}
          </button>
        )}
        <a className={due ? 'plain' : 'pill'} aria-describedby="csv-privacy" download="quorate-receipt.csv" href={receiptFile(game, personal, team)}>
          <Icon icon={Download02Icon} />Download receipt
        </a>
        {me.status === 'booked' && <CalendarLink venue={game.venue} startsAt={game.startsAt} />}
      </div>
      <p className="fine" id="csv-privacy">The CSV includes your private limit.</p>
      {team.length > 0 && (
        <Disclosure title="Team totals">
          <Ledger rows={team} />
        </Disclosure>
      )}
    </>
  )
}
