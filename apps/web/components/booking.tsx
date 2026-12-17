'use client'

import { display, football, game, paidGame, waiting } from '@quorate/domain'
import { useExampleFixture } from './example-fixture'
import { Fixture } from './fixture'
import ArrowLeft02Icon from '@hugeicons/core-free-icons/ArrowLeft02Icon'
import LockKeyholeIcon from '@hugeicons/core-free-icons/LockKeyholeIcon'
import RefreshCcwIcon from '@hugeicons/core-free-icons/RefreshCcwIcon'
import { Icon } from './icon'
import { useEffect, useState } from 'react'
import { Arrow, price } from './brand'
import { focusBooking, GameShell } from './game-shell'
import { Disclosure } from './disclosure'
import { Ledger, Receipt, type Stage } from './receipt'

const headings: Record<Stage, string> = {
  invite: 'One place left at Riverside.',
  closed: 'The game is off.',
  booked: 'Demo booking complete.',
  returns: 'Eight players have paid.',
  due: `You’re owed ${display(paidGame.credit)} test CKB.`,
  received: `You received ${display(paidGame.credit)} test CKB.`,
}
const [full, nine] = waiting.options

function Limit({ limit, select }: { limit: bigint; select: (value: bigint) => void }) {
  return (
    <>
      <p>
        As the tenth player you pay <b>{price}&nbsp;test&nbsp;CKB</b>. This demo skips to the deadline.
      </p>
      <fieldset>
        <legend>
          <Icon icon={LockKeyholeIcon} /> What’s the most you’ll pay?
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
      <p className="fine" aria-live="polite">
        We hold your private limit of {display(limit)}&nbsp;test&nbsp;CKB. {limit === game.share
          ? `All ${full.size} must join at this price.`
          : `The unused ${display(limit - game.share)} is never charged.`}
      </p>
      <Disclosure title="Why can’t nine play?">
        <p>
          With nine players, each share costs {display(nine.share)} test CKB. Only {nine.eligible} players set a limit that high. With fewer players, the price goes up again.
        </p>
      </Disclosure>
    </>
  )
}

export function Booking({ mode }: { mode: 'invite' | 'returns' }) {
  const fixture = useExampleFixture()
  const [stage, setStage] = useState<Stage>(mode)
  const [limit, setLimit] = useState(game.share)
  const isReturn = mode === 'returns'
  const count =
    stage === 'returns'
      ? paidGame.before.size
      : stage === 'invite' || stage === 'closed'
        ? game.interested
        : game.capacity
  const roster = stage === 'invite' || stage === 'closed' ? 'interested' : 'booked'
  const key = `quorate-simulation-${mode}`
  const [ready, setReady] = useState(false)
  const [warning, setWarning] = useState('')

  useEffect(() => {
    setReady(true)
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
    if (stage !== status) focusBooking()
  }

  if (!ready || !fixture) {
    return <GameShell title={isReturn ? 'Refund demo' : 'Booking demo'} loading><p role="status">Loading your simulation…</p></GameShell>
  }

  return (
    <GameShell title={headings[stage]} stage={stage}
      fixture={
        <Fixture when={fixture.kickoff} count={count} state={roster} total={display(game.total)}
          deadline={stage === 'invite' ? fixture.deadline : undefined}
          status={isReturn ? 'Refund walkthrough' : stage === 'invite' ? 'Booking walkthrough' : stage === 'closed' ? 'No booking' : 'Pitch booked'}
        />
      }
    >
      {stage === 'invite' ? (
        <Limit limit={limit} select={(value) => update(stage, value)} />
      ) : stage === 'returns' ? (
        <>
          <p>
            In this walkthrough you simulate all eight refunds. You each paid {display(paidGame.before.share)} test CKB. If two more join, your share falls automatically to {price}. The venue owes you the difference.
          </p>
          <Ledger
            rows={[
              ['You paid', paidGame.before.share],
              ['Your share with ten players', paidGame.after.share],
              ['The venue would owe you', paidGame.credit],
            ]}
          />
        </>
      ) : (
        <Receipt stage={stage} limit={limit} />
      )}
      <div className="actions">
        {stage === 'invite' && (
          <>
            <button type="button" className="pill" onClick={() => update('booked')}>
              Join for up to {display(limit)} test CKB <Arrow />
            </button>
            <button type="button" className="plain" onClick={() => update('closed')}>
              See what happens without me
            </button>
          </>
        )}
        {stage === 'closed' && (
          <button type="button" className="pill" onClick={() => update(mode)}>
            Try joining <Arrow />
          </button>
        )}
        {stage === 'booked' && (
          <a className="pill" href="/demo/returns">
            Try the refund demo <Arrow />
          </a>
        )}
        {stage === 'returns' && (
          <button type="button" className="pill" onClick={() => update('due')}>
            Add two players at {price} each <Arrow />
          </button>
        )}
        {stage === 'due' && (
          <button type="button" className="pill" onClick={() => update('received')}>
            Simulate all eight refunds <Arrow />
          </button>
        )}
        {stage === 'received' && (
          <a className="pill" href="/demo">
            Back to the first game <Arrow />
          </a>
        )}
        {(stage === 'booked' || stage === 'received') && (
          <a className="plain" href="/games/new">Organise your own game</a>
        )}
      </div>
      <div className="back-row demo-nav">
        <a href="/#game"><Icon icon={ArrowLeft02Icon} />Back to the split</a>
        {stage !== mode && (
          <button type="button" onClick={() => update(mode, game.share)}>
            <Icon icon={RefreshCcwIcon} />Start over
          </button>
        )}
      </div>
      <p className="fine">Walkthrough progress stays in this tab. Only shared games appear in your dashboard records. Test CKB has no cash value.</p>
      <a className="plain" href={isReturn ? '/dashboard/refunds' : '/dashboard/receipts'}>
        {isReturn ? 'View shared game refunds' : 'View shared game receipts'} <Arrow />
      </a>
      {warning && <p role="alert">{warning}</p>}
    </GameShell>
  )
}
