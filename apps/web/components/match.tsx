'use client'

import { display, game, quoted, waiting } from '@quorate/domain'
import { CalendarDays, Clock3, MapPin, UsersRound, Waves } from 'lucide-react'
import { useState } from 'react'
import { Arrow, kickoff, price } from './brand'

const facts = [
  [
    'river',
    <>
      <Waves size={36} strokeWidth={3} />
      Riverside
    </>,
  ],
  [
    'date',
    <>
      <CalendarDays size={30} />
      <span>
        <small>Thursday</small>17 DEC
      </span>
    </>,
  ],
  [
    'format',
    <>
      5<i>v</i>5
    </>,
  ],
  [
    'time',
    <>
      <Clock3 size={30} />
      19:00 GMT
    </>,
  ],
  [
    'roster-stat',
    <>
      <UsersRound size={32} />
      <span>
        {game.interested}/{game.capacity}
        <small>Interested</small>
      </span>
    </>,
  ],
  [
    'venue',
    <>
      <MapPin size={28} />
      London
    </>,
  ],
] as const

export function MatchStrip() {
  return (
    <section className="marquee" aria-label="Riverside match details">
      <div className="rail">
        {[1, 2, 3, 4].map((repeat) =>
          facts.map(([id, content]) => (
            <div className={id} key={id + repeat} aria-hidden={repeat !== 1}>
              {content}
            </div>
          )),
        )}
      </div>
    </section>
  )
}

const [ten, nine] = waiting.options
const sides = [-1, 1] as const
const shifts = [0, 1, 2, 3, 4] as const

export function Match() {
  const [preview, setPreview] = useState(false)
  const offer = preview ? quoted.options[0] : nine
  return (
    <section id="game" className="game" aria-labelledby="game-title">
      <h2 id="game-title">
        <span>What changes when</span>
        <br />
        <span>you join the game?</span>
      </h2>
      <div className="split">
        <svg className="threads" viewBox="0 0 1440 410" preserveAspectRatio="none" aria-hidden="true">
          {sides.map((side) =>
            shifts.map((i) => {
              const x = 720 + side * 340,
                y = 50 + 76 * i
              const d = `M${720 + side * 735} ${y + (i - 2) * 44} Q${x + side * 200} ${y} ${x} ${y}`
              return (
                <g key={`${side}:${i}`}>
                  <path d={d} />
                  <path className="trace" pathLength={1} d={d} />
                </g>
              )
            }),
          )}
        </svg>
        <div className="tagline">
          <span className="chip">
            <i className="sprite club" /> Riverside
          </span>
          <span>{kickoff}</span>
        </div>
        <div className="tagline">
          <span>Five-a-side</span>
          <span className="chip">
            <i className="sprite clock" /> {display(game.total)} test CKB
          </span>
          <span>1 hour</span>
        </div>
        <div className="tagline choices">
          <button type="button" aria-pressed={!preview} onClick={() => setPreview(false)}>
            {nine.size} interested
          </button>
          <button type="button" aria-pressed={preview} onClick={() => setPreview(true)}>
            {ten.size} with you
          </button>
        </div>
        <div aria-live="polite" className="quote">
          <h3>
            <span key={offer.size}>{display(offer.share)}</span> test CKB each
          </h3>
          <p>
            {preview
              ? 'All ten can afford their share.'
              : `Only ${nine.eligible} of ${nine.size} can afford this split.`}
          </p>
        </div>
      </div>
      <div className="game-actions">
        <a className="pill dark" href="/demo">
          Join for {price} test CKB <Arrow />
        </a>
        <a className="plain-link" href="#short">
          Why can’t nine play?
        </a>
      </div>
    </section>
  )
}
