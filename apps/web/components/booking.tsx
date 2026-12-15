'use client'

import { display, football, game, paidGame, waiting } from '@quorate/domain'
import { Scene } from './scene'
import { ArrowLeft, LockKeyhole, RotateCcw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Arrow, Logo, Mode, price } from './brand'
import { Ledger, Receipt, type Stage } from './receipt'

const headings: Record<Stage, string> = {
  invite: 'One more player gets the game on.',
  closed: 'The game is off.',
  booked: 'You’re playing Thursday.',
  returns: 'Eight paid. Two more want in.',
  due: `${display(paidGame.credit)} due back.`,
  received: `${display(paidGame.credit)} received.`,
}
const [full, nine] = waiting.options

function Limit({ limit, select }: { limit: bigint; select: (value: bigint) => void }) {
  return (
    <>
      <p>
        With you, all {full.size} can play for <b>{price} test CKB each</b>. If the group falls short, nobody
        covers the difference.
      </p>
      <fieldset>
        <legend>
          <LockKeyhole size={16} /> Your private limit
        </legend>
        <div className="options">
          {football.map(({ size, share }) => (
            <label key={size}>
              <input type="radio" name="maximum" checked={share === limit} onChange={() => select(share)} />
              <b>{display(share)}</b>
              <span>
                {size}
                {size < game.capacity ? '+' : ''} players
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <p className="fine">
        Maximum {display(limit)} test CKB for this game. No fees. Once booked, your share can only go down.
      </p>
      <details>
        <summary>Why can’t nine play?</summary>
        <p>
          At {display(nine.share)} each, only {nine.eligible} qualify. The pitch needs at least eight. With
          ten, everyone can afford {price}.
        </p>
      </details>
    </>
  )
}

export function Booking({ mode }: { mode: 'invite' | 'returns' }) {
  const [stage, setStage] = useState<Stage>(mode)
  const [limit, setLimit] = useState(game.share)
  const heading = useRef<HTMLHeadingElement>(null)
  const isReturn = mode === 'returns'
  const count =
    stage === 'returns'
      ? paidGame.before.size
      : stage === 'invite' || stage === 'closed'
        ? game.interested
        : game.capacity
  const roster = stage === 'closed' ? 'interested at close' : stage === 'invite' ? 'interested' : 'booked'
  const key = `quorate-simulation-${mode}`
  const [warning, setWarning] = useState('')

  useEffect(() => {
    try {
      const saved = window.sessionStorage.getItem(key)
      if (!saved) return
      const [status, value] = saved.split('/')
      const rate = football.find((item) => String(item.share) === value)
      if (!rate) return
      const stages: Stage[] = isReturn ? ['returns', 'due', 'received'] : ['invite', 'booked', 'closed']
      const savedStage = stages.find((stage) => stage === status)
      if (savedStage) {
        setStage(savedStage)
        setLimit(rate.share)
      }
    } catch {
      setWarning('Storage unavailable. This example resets on refresh.')
    }
  }, [key, isReturn])

  function update(status: Stage, amount = limit) {
    setLimit(amount)
    setStage(status)
    try {
      window.sessionStorage.setItem(key, `${status}/${amount}`)
    } catch {
      setWarning('Storage unavailable. This example resets on refresh.')
    }
    if (stage !== status) {
      heading.current?.focus({ preventScroll: true })
      window.scrollTo(0, 0)
    }
  }

  return (
    <div className="demo" data-stage={stage}>
      <header className="topbar demo-head">
        <Logo />
        <div className="spacer" />
        <Mode />
      </header>
      <main className="booking">
        <div className="poster">
          <div className="fixture-label">
            <i className="sprite flag" aria-hidden="true" />
            {isReturn ? 'Separate paid game' : 'Match invitation'}
          </div>
          <div className="fixture">Riverside five-a-side</div>
          <p>
            Thu 17 Dec 2026 · <span>19:00–20:00 GMT</span> · London
          </p>
          <Scene key={stage} name={isReturn ? 'returns' : 'riverside'} poster />
          <div className="kits" aria-hidden="true">
            {Array.from({ length: game.capacity }, (_, n) => n + 1).map((n) => (
              <i key={n} data-occupied={n <= count} />
            ))}
          </div>
          <p className="roster-count">
            {count} of {game.capacity} {roster}
          </p>
        </div>
        <section className="booking-content">
          <div className="back-row">
            <a href="/#game">
              <ArrowLeft size={17} />
              Match page
            </a>
            {stage !== mode && (
              <button type="button" onClick={() => update(mode, game.share)}>
                <RotateCcw size={15} />
                Start over
              </button>
            )}
          </div>
          <h1 ref={heading} tabIndex={-1} aria-live="polite">
            {headings[stage]}
          </h1>
          <div className="booking-summary">
            {count} {roster} · {display(game.total)} test CKB pitch
            {stage === 'invite' && <span> · Join by 17:00 GMT</span>}
          </div>
          {stage === 'invite' ? (
            <Limit limit={limit} select={(value) => update(stage, value)} />
          ) : stage === 'returns' ? (
            <>
              <p>
                You’re one of the original eight. Two friends can join together at {price} each. The pitch
                price stays the same.
              </p>
              <Ledger
                rows={[
                  ['You paid', paidGame.before.share],
                  ['With ten players', paidGame.after.share],
                  ['You’d get back', paidGame.credit],
                ]}
              />
            </>
          ) : (
            <Receipt stage={stage} limit={limit} />
          )}
          <div className="actions">
            {stage === 'invite' && (
              <>
                <button type="button" className="pill dark" onClick={() => update('booked')}>
                  Join up to {display(limit)} test CKB <Arrow />
                </button>
                <button type="button" className="plain" onClick={() => update('closed')}>
                  See what happens without me
                </button>
              </>
            )}
            {stage === 'closed' && (
              <button type="button" className="pill dark" onClick={() => update(mode)}>
                Try joining <Arrow />
              </button>
            )}
            {stage === 'booked' && (
              <a className="pill dark" href="/demo/returns">
                See a paid game get cheaper <Arrow />
              </a>
            )}
            {stage === 'returns' && (
              <button type="button" className="pill dark" onClick={() => update('due')}>
                Admit two for {price} each <Arrow />
              </button>
            )}
            {stage === 'due' && (
              <button type="button" className="pill dark" onClick={() => update('received')}>
                Simulate eight returns <Arrow />
              </button>
            )}
            {stage === 'received' && (
              <a className="pill dark" href="/demo">
                Open the first game <Arrow />
              </a>
            )}
          </div>
          <p className="fine">Illustrative amounts in test CKB. No wallet or real booking.</p>
          {warning && <p role="alert">{warning}</p>}
        </section>
      </main>
    </div>
  )
}
