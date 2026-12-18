import DashboardSquare01Icon from '@hugeicons/core-free-icons/DashboardSquare01Icon'
import type { ReactNode } from 'react'
import { formatDeadline, formatKickoff } from '../lib/fixture-time'
import { football } from '@quorate/domain'
import { type GameView, samples } from '../lib/games'
import { Workspace } from './dashboard/workspace'
import { Fixture } from './fixture'
import { Icon } from './icon'

export function focusBooking() {
  const trigger = document.activeElement
  requestAnimationFrame(() => {
    if (document.activeElement !== trigger && document.activeElement !== document.body) return
    document.querySelector<HTMLElement>('.booking h1')?.focus({ preventScroll: true })
    window.scrollTo({ top: 0, behavior: 'instant' })
  })
}

type GameDetails = Pick<GameView, 'venue' | 'startsAt' | 'deadline' | 'total' | 'state' | 'count' | 'seed'>

export function Places({ seed, count, organising }: Pick<GameView, 'seed' | 'count'> & { organising?: boolean }) {
  const left = football[0].size - count
  return <p className="fine places-left">
    <b>{samples[seed]} samples · {left} {left === 1 ? 'place' : 'places'} left</b>
    {organising && ' · You’re organising only.'}
  </p>
}

const labels = { open: 'Five-a-side', booked: 'Pitch booked', cancelled: 'Cancelled', unfilled: 'No booking' }

export function GameFacts({ game, children }: { game: GameDetails; children?: ReactNode }) {
  return (
    <Fixture
      count={game.count}
      state={game.state === 'booked' ? 'booked' : samples[game.seed] ? 'listed' : 'interested'}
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
