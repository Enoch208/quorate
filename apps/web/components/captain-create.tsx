'use client'

import { display, football, schedule } from '@quorate/domain'
import ArrowLeft02Icon from '@hugeicons/core-free-icons/ArrowLeft02Icon'
import FootballPitchIcon from '@hugeicons/core-free-icons/FootballPitchIcon'
import ArrowDown01Icon from '@hugeicons/core-free-icons/ArrowDown01Icon'
import { Icon } from './icon'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import { fromLondonInput } from '../lib/fixture-time'
import { createGame } from '../lib/game-client'
import { fees, gaps, hour, type Preferences, useCaptainDraft } from './captain-draft'
import { amount, samples } from '../lib/games'
import { Arrow } from './brand'
import { focusBooking, GameFacts, GameShell, Places } from './game-shell'

function Rates({ total }: { total: string }) {
  const rates = schedule(amount(total), football.map(({ size }) => size))
  return (
    <div className="split-rates">
      <h3>Price per player <span>test CKB</span></h3>
      <dl className="captain-rates">
        {rates.map(({ size, share }) => (
          <div key={size}>
            <dt>{size} players</dt>
            <dd>{display(share)}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

export function CreateGame({ previous }: { previous?: Preferences }) {
  const repeating = Boolean(previous)
  const { fields, update, warning: storageWarning, clear } = useCaptainDraft(previous)
  const [publishing, setPublishing] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(false)
  const message = useRef<HTMLParagraphElement>(null)

  useEffect(() => {
    if (error) message.current?.focus()
  }, [error])

  if (!fields) {
    return <GameShell title="Organise a game."><p role="status">Preparing your invitation…</p></GameShell>
  }

  const { venue, start, lead, total, seed, review: key } = fields

  function step(review: string) {
    setError('')
    update({ review })
    focusBooking()
  }

  const startsAt = fromLondonInput(start)
  const cutoff = Date.parse(startsAt) - lead * hour
  const deadline = Number.isFinite(cutoff) ? new Date(cutoff).toISOString() : ''
  const preview = { venue: venue.trim(), startsAt, deadline, total, seed }
  const draft = key ? preview : null

  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (venue.trim().length < 2) return setError('Enter a venue with at least two characters.')
    if (!startsAt || !Number.isFinite(cutoff)) return setError('Choose a valid kick-off time in London.')
    if (cutoff <= Date.now()) return setError('The joining deadline has passed. Choose a later kick-off or a shorter gap.')
    step(crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join('-'))
  }

  async function publish() {
    if (!draft || pending.current) return
    pending.current = true
    setPublishing(true)
    setError('')
    try {
      const game = await createGame(draft, key)
      clear()
      window.location.replace(`/games/${encodeURIComponent(game.id)}`)
    } catch (reason) {
      pending.current = false
      setPublishing(false)
      setError(reason instanceof Error ? reason.message : 'Couldn’t publish this game. Try again.')
    }
  }

  const warning = error && <p ref={message} className="captain-error" role="alert" tabIndex={-1}>{error}</p>

  return (
    <GameShell title={draft ? 'Review the invitation.' : repeating ? 'Play again.' : 'Organise a game.'}
      draft={!draft}
      fixture={
        <GameFacts game={{ ...preview, state: 'open', count: samples[preview.seed] }}>
          {!draft && <Rates total={preview.total} />}
        </GameFacts>
      }
    >
      {storageWarning && <p role="alert">{storageWarning}</p>}
      {draft ? (
        <div className="captain">
          <div className="back-row">
            <button type="button" disabled={publishing} onClick={() => step('')}>
              <Icon icon={ArrowLeft02Icon} /> Edit details
            </button>
            <span>Step 2 of 2</span>
          </div>
          <Places seed={seed} count={samples[seed]} organising />
          <Rates total={draft.total} />
          <p>We book the largest group that can all pay the same share. Anyone left out pays nothing.</p>
          <p className="fine">If more players join after booking, the venue owes earlier players the difference.</p>
          {warning}
          <div className="actions">
            <button type="button" className="pill" onClick={publish} disabled={publishing}>
              {publishing ? 'Publishing…' : 'Publish invitation'} <Arrow />
            </button>
          </div>
          <p className="fine">Anyone with the link can join. You can join as a player too.</p>
        </div>
      ) : (
        <form className="captain" onSubmit={review} onChange={() => setError('')}>
          <div className="back-row">
            <h2><Icon icon={FootballPitchIcon} />Game details</h2><span>Step 1 of 2</span>
          </div>
          <label className="captain-field">
            Venue
            <input required name="venue" value={venue} onChange={(event) => update({ venue: event.target.value })} maxLength={80} />
          </label>
          <div className="captain-timing">
            <label className="captain-field">
              Kick-off
              <input required name="startsAt" type="datetime-local" value={start} onChange={(event) => update({ start: event.target.value })} />
            </label>
            <label className="captain-field">
              Join by
              <select name="lead" value={lead} onChange={(event) => update({ lead: Number(event.target.value) })}>
                {previous && !gaps.includes(previous.lead) && <option value={previous.lead}>Same gap as last time</option>}
                {gaps.map((value) => <option key={value} value={value}>{value} hour{value > 1 ? 's' : ''} before kick-off</option>)}
              </select>
              <Icon icon={ArrowDown01Icon} className="select-arrow" />
            </label>
          </div>
          <p className="fine">Demo · London time · 60 minutes · 8 to 10 players</p>
          <fieldset>
            <legend>Pitch fee in test CKB</legend>
            <div className="options">
              {fees.map((fee) => (
                <label key={fee}>
                  <input type="radio" name="fee" checked={fee === total} onChange={() => update({ total: fee })} />
                  <b>{fee}</b>
                </label>
              ))}
            </div>
          </fieldset>
          <label className="captain-field">
            Starting group
            <select name="seed" value={seed} onChange={(event) => {
              const value = event.target.value
              if (value === 'nine' || value === 'eight' || value === 'empty') update({ seed: value })
            }}>
              <option value="empty">Invite my team · {samples.empty} samples</option>
              <option value="eight">Try late joins · {samples.eight} samples</option>
              <option value="nine">Quick finish · {samples.nine} samples</option>
            </select>
            <Icon icon={ArrowDown01Icon} className="select-arrow" />
          </label>
          <p className="fine">
            {seed === 'nine' ? 'One more player makes the equal split possible.' : seed === 'eight'
              ? 'Book with eight, then add players to try refunds.'
              : repeating ? 'Everyone joins again and sets a new limit.' : 'Share your invitation to fill every place yourself.'}
          </p>
          {warning}
          <div className="actions">
            <button type="submit" className="pill">Review invitation <Arrow /></button>
            {!repeating && <a className="plain" href="/evidence">See recorded Fiber runs</a>}
          </div>
        </form>
      )}
    </GameShell>
  )
}
