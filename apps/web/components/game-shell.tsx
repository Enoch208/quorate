import DashboardSquare01Icon from '@hugeicons/core-free-icons/DashboardSquare01Icon'
import type { ReactNode } from 'react'
import { formatDeadline, formatKickoff } from '../lib/fixture-time'
import type { GameView } from '../lib/games'
import { Workspace } from './dashboard/workspace'
import { Fixture } from './fixture'
import { Icon } from './icon'

export function focusBooking() {
  requestAnimationFrame(() => {
    document.querySelector<HTMLElement>('.booking h1')?.focus({ preventScroll: true })
    window.scrollTo({ top: 0, behavior: 'instant' })
  })
}

type GameDetails = Pick<GameView, 'venue' | 'startsAt' | 'deadline' | 'total' | 'state' | 'count'>

const labels = { open: 'Five-a-side', booked: 'Pitch booked', cancelled: 'Cancelled', unfilled: 'No booking' }

export function GameFacts({ game, children }: { game: GameDetails; children?: ReactNode }) {
  return (
    <Fixture
      count={game.count}
      state={game.state === 'booked' ? 'booked' : 'interested'}
      status={labels[game.state]}
      venue={game.venue || 'Your venue'}
      when={game.startsAt ? formatKickoff(game.startsAt) : 'Choose a kick-off time'}
      total={game.total}
      deadline={game.state === 'open' && game.deadline ? formatDeadline(game.deadline) : undefined}
    >
      {children}
    </Fixture>
  )
}

type ShellProps = {
  title: string
  children: ReactNode
  game?: GameView
  fixture?: ReactNode
  draft?: boolean
  stage?: string
  loading?: boolean
}

export function GameShell({ title, children, game, fixture, draft, stage, loading }: ShellProps) {
  const preview = fixture ?? (game && <GameFacts game={game} />)
  return (
    <Workspace detail={preview ? 'ready' : 'pending'} current={game}>
      <div className="booking" data-stage={stage} aria-busy={loading}>
        <div className="workspace-head">
          <h1 aria-live="polite" tabIndex={-1}>{title}</h1>
          <a className="join-link return-home" href="/dashboard" aria-label="Dashboard" title="Dashboard">
            <Icon icon={DashboardSquare01Icon} /><span>Dashboard</span>
          </a>
        </div>
        <div className="booking-layout" data-draft={draft}>
          {preview}
          <section className="booking-content sheet" aria-label={title}>
            {children}
          </section>
        </div>
      </div>
    </Workspace>
  )
}
