import Calendar03Icon from '@hugeicons/core-free-icons/Calendar03Icon'
import Clock01Icon from '@hugeicons/core-free-icons/Clock01Icon'
import UserGroupIcon from '@hugeicons/core-free-icons/UserGroupIcon'
import Wallet03Icon from '@hugeicons/core-free-icons/Wallet03Icon'
import { game } from '@quorate/domain'
import Image from 'next/image'
import type { ReactNode } from 'react'
import pitch from '../art/riverside.png'
import { kickoff } from './brand'
import { Icon } from './icon'

export function PitchPhoto() {
  return <Image src={pitch} alt="" fill sizes="(max-width: 700px) 100vw, (max-width: 1200px) 60vw, 820px" loading="eager" placeholder="blur" />
}

type FixtureProps = {
  mode?: 'Demo' | 'Fiber testnet'
  count: number
  capacity?: number
  state: 'booked' | 'interested' | 'held' | 'paid'
  venue?: string
  when?: string
  total: string
  deadline?: string
  status?: string
  children?: ReactNode
}

export function Fixture({ mode = 'Demo', count, capacity = game.capacity, state, venue = 'Riverside five-a-side', when = kickoff, total, deadline, status, children }: FixtureProps) {
  return (
    <section className="fixture" aria-label="Game details">
      <div className="slot pitch-cover">
        <PitchPhoto />
        <div className="feature-state"><i /><span className="fixture-mode">{mode}</span> · {status ?? 'Five-a-side'}</div>
        <strong>{venue}</strong>
        <div className="kickoff"><Icon icon={Calendar03Icon} /><span>{when}</span></div>
      </div>
      <div className="fixture-info">
        <div className="roster">
          <span><Icon icon={UserGroupIcon} />{count} of {capacity} {state}</span>
          <span className="places" aria-hidden="true">
            {Array.from({ length: capacity }, (_, index) => (
              <i key={String(index + 1)} data-filled={index < count} />
            ))}
          </span>
        </div>
        <div className="booking-summary">
          <span><Icon icon={Wallet03Icon} />Pitch fee</span>
          <b>{total} test CKB total</b>
        </div>
        {deadline && (
          <div className="booking-summary">
            <span><Icon icon={Clock01Icon} />Join by</span>
            <b>{deadline}</b>
          </div>
        )}
        {children}
      </div>
    </section>
  )
}
