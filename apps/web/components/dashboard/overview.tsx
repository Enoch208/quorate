'use client'

import { display } from '@quorate/domain'
import Calendar03Icon from '@hugeicons/core-free-icons/Calendar03Icon'
import CircleArrowDownLeftIcon from '@hugeicons/core-free-icons/CircleArrowDownLeftIcon'
import CircleArrowUpRightIcon from '@hugeicons/core-free-icons/CircleArrowUpRightIcon'
import LockKeyholeIcon from '@hugeicons/core-free-icons/LockKeyholeIcon'
import RefreshCcwIcon from '@hugeicons/core-free-icons/RefreshCcwIcon'
import UserGroupIcon from '@hugeicons/core-free-icons/UserGroupIcon'
import Link from 'next/link'
import { PitchPhoto } from '../fixture'
import { formatKickoff } from '../../lib/fixture-time'
import { amount, type GameView, interest, type PlayerView } from '../../lib/games'
import { useExampleFixture } from '../example-fixture'
import { Arrow } from '../brand'
import { Icon } from '../icon'
import { due, fixtureLink, nextAction, status } from './data'
import { Schedule } from './schedule'
import { useGames } from './workspace'

function action(game?: GameView) {
  if (!game) return 'Open walkthrough'
  if (due(game)) return game.captain ? 'Review refunds' : 'View refund'
  if (game.captain) return 'Manage game'
  return game.state === 'open' ? 'View my place' : 'View receipt'
}

function Featured({ game }: { game?: GameView }) {
  const fixture = useExampleFixture()
  return (
    <section className="highlight-game pitch-cover" aria-label={game ? 'Featured game' : 'Example game'}>
      <PitchPhoto />
      <div className="feature-state"><i />{game ? `Demo · ${status(game)}` : 'Demo · Walkthrough'}</div>
      <h2>{game?.venue ?? 'Riverside five-a-side'}</h2>
      <p>
        <Icon icon={Calendar03Icon} />
        <span>{game ? formatKickoff(game.startsAt) : fixture?.kickoff}</span>
      </p>
      {game
        ? <p><Icon icon={UserGroupIcon} />{game.state === 'booked' ? `${game.count} of ${game.rates[0].size} booked` : interest(game)}</p>
        : <p>Progress stays in this tab. Only shared games count towards your totals.</p>}
      <a className="pill" href={game ? fixtureLink(game) : '/demo'}>{action(game)} <Arrow /></a>
    </section>
  )
}

const rows = [
  { field: 'held', label: 'On hold', icon: LockKeyholeIcon },
  { field: 'paid', label: 'Paid', icon: CircleArrowUpRightIcon },
  { field: 'owed', label: 'Refunds due', icon: RefreshCcwIcon },
  { field: 'received', label: 'Received back', icon: CircleArrowDownLeftIcon },
] as const

function Money() {
  const games = useGames()
  function total(field: keyof Omit<PlayerView, 'status'>) {
    return games.reduce((sum, { me }) => sum + (me ? amount(me[field]) : 0n), 0n)
  }
  return (
    <section className="money" aria-labelledby="money-title">
      <div><h2 id="money-title">Your money</h2><span>test CKB</span></div>
      <dl>
        {rows.map(({ field, label, icon }) => (
          <div key={field}>
            <dt><Icon icon={icon} />{label}</dt>
            <dd>{display(total(field))}</dd>
          </div>
        ))}
      </dl>
      <Link className="text-link" aria-label="View receipts" href="/dashboard/receipts"><div><span>View </span>receipts</div> <Arrow /></Link>
    </section>
  )
}

export function Overview() {
  const games = useGames()
  return (
    <div className="dashboard-overview">
      <div className="dashboard-summary">
        <Featured game={nextAction(games)} />
        <Money />
      </div>
      <Schedule />
    </div>
  )
}
