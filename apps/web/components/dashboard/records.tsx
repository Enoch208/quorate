'use client'

import ArrowRight01Icon from '@hugeicons/core-free-icons/ArrowRight01Icon'
import Calendar03Icon from '@hugeicons/core-free-icons/Calendar03Icon'
import ReceiptTextIcon from '@hugeicons/core-free-icons/ReceiptTextIcon'
import Search01Icon from '@hugeicons/core-free-icons/Search01Icon'
import TransactionHistoryIcon from '@hugeicons/core-free-icons/TransactionHistoryIcon'
import { useState } from 'react'
import { formatDeadline, formatKickoff } from '../../lib/fixture-time'
import { amount, type GameView } from '../../lib/games'
import { Arrow } from '../brand'
import { Icon } from '../icon'
import { active, due, fixtureLink, status } from './data'
import { useGames } from './workspace'

type Section = 'games' | 'receipts' | 'refunds'
const empty = {
  games: {
    icon: Calendar03Icon,
    title: 'No games yet',
    text: 'Start a shared game or join one with an invitation from your captain.',
  },
  receipts: {
    icon: ReceiptTextIcon,
    title: 'No receipts yet',
    text: 'Join a shared game to see your private receipt here.',
  },
  refunds: {
    icon: TransactionHistoryIcon,
    title: 'No refunds yet',
    text: 'Shared games show what the venue owes and what you’ve received.',
  },
}

const filters = {
  games: ['All', 'Upcoming', 'Past', 'As captain', 'As player'],
  receipts: ['All', 'Held', 'Paid', 'Released'],
  refunds: ['All', 'Due', 'Received'],
}

function records(games: GameView[], section: Section) {
  if (section === 'receipts') return games.filter(game => game.me)
  if (section === 'refunds') return games.filter(game => due(game) || amount(game.captain ? game.ledger.refunded : game.me?.received ?? '0'))
  return games
}

function matches(game: GameView, filter: string) {
  switch (filter) {
    case 'As captain': return game.captain
    case 'As player': return !!game.me
    case 'Past': return !active(game)
    case 'Upcoming': return active(game)
    case 'Held': return game.me?.status === 'waiting'
    case 'Paid': return game.me?.status === 'booked'
    case 'Released': return amount(game.me?.released ?? '0') > 0n
    case 'Due': return due(game) > 0n
    case 'Received': return amount(game.captain ? game.ledger.refunded : game.me?.received ?? '0') > 0n
    default: return true
  }
}

function detail({ me, captain, ledger, rates, count }: GameView, section: Section) {
  if (section === 'refunds') {
    const owed = captain ? ledger.owed : me?.owed
    const received = captain ? ledger.refunded : me?.received
    return `${owed} due · ${received} received`
  }
  if (section === 'receipts' && me) {
    if (me.status === 'waiting') return `${me.held} held`
    if (me.status === 'released') return `${me.released} released`
    return amount(me.released) > 0n ? `${me.paid} paid · ${me.released} released` : `${me.paid} paid`
  }
  return `${count} of ${rates[0].size} players`
}

function note(game: GameView, section: Section) {
  if (section === 'refunds') return game.captain ? 'Team' : 'Personal'
  if (section === 'receipts' && game.me) {
    const { me } = game
    if (amount(me.owed)) return `${me.owed} owed`
    if (amount(me.received)) return `${me.received} received`
    if (me.status === 'waiting') return 'On the list'
    if (me.status === 'released') return 'No charge'
    return 'Booked'
  }
  return status(game)
}

function priority(game: GameView) {
  if (due(game)) return 0
  if (active(game)) return 1
  return 2
}

export function GameList({ games, section = 'games' }: { games: GameView[]; section?: Section }) {
  const ordered = games.slice().sort((a, b) => priority(a) - priority(b) ||
    (active(a) ? a.startsAt.localeCompare(b.startsAt) : b.startsAt.localeCompare(a.startsAt)))
  return (
    <ul className="game-rows">
      {ordered.map(game => {
        const receipt = section === 'receipts'
        const href = receipt ? `/receipts/${game.id}` : fixtureLink(game)
        const role = game.captain ? game.me ? 'Captain + player' : 'Captain' : 'Player'
        const pending = receipt ? amount(game.me?.owed ?? '0') : due(game)
        return (
          <li key={game.id}>
            <a href={href} className="game-row">
              <span className="record-icon"><Icon icon={section === 'games' ? Calendar03Icon : ReceiptTextIcon} /></span>
              <div>
                <h3>{game.venue}</h3>
                <span>{role} · <time dateTime={game.startsAt}>{formatDeadline(game.startsAt)}</time></span>
              </div>
              <span className="record-amount">{detail(game, section)}</span>
              <span data-pending={pending > 0n} className="record-status">{note(game, section)}</span>
              <Icon icon={ArrowRight01Icon} className="record-next" />
            </a>
          </li>
        )
      })}
    </ul>
  )
}

export function Records({ section }: { section: Section }) {
  const games = records(useGames(), section)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('All')
  const { icon, title, text } = empty[section]
  if (!games.length) {
    return (
      <div className="records-empty">
        <Icon icon={icon} /><h2>{title}</h2><p>{text}</p>
        <p>Riverside is a walkthrough. Its receipts stay in this tab and never appear in shared records.</p>
        <a className="text-link" href={section === 'refunds' ? '/demo/returns' : '/demo'}>Return to the example <Arrow /></a>
        <a className="text-link" href="/games/new">Create a shared game <Arrow /></a>
      </div>
    )
  }
  const results = games.filter(game => matches(game, filter) &&
    `${game.venue} ${formatKickoff(game.startsAt)}`.toLowerCase().includes(query.toLowerCase().trim()))
  return (
    <section className="records" aria-label="Game records">
      <div className="record-tools">
        <label><Icon icon={Search01Icon} /><input type="search" placeholder="Venue or date" aria-label="Search by venue or date"
          value={query} onChange={event => setQuery(event.target.value)} /></label>
        <select aria-label="Filter records" value={filter} onChange={event => setFilter(event.target.value)}>
          {filters[section].map(value => <option key={value}>{value}</option>)}
        </select>
      </div>
      <p className="record-note">
        {section === 'games' && 'Games you’ve organised or joined in this browser.'}
        {section === 'receipts' && 'Your receipts for shared games in test CKB. Walkthroughs stay separate.'}
        {section === 'refunds' && 'Shared games only. Team totals in test CKB cover everyone in games you organise.'}
      </p>
      {results.length ? <GameList games={results} section={section} /> : (
        <div className="records-empty">
          <h2>No results</h2><p>Try a different venue, date or filter.</p>
          <button type="button" className="text-link" onClick={() => { setQuery(''); setFilter('All') }}>Clear filters</button>
        </div>
      )}
    </section>
  )
}
