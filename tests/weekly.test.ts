import assert from 'node:assert/strict'
import { test } from 'node:test'
import { display } from '../packages/domain/booking.ts'
import { dateLabel, dates, maximum, money, validateTerms, type WeeklyRule } from '../apps/web/lib/weekly.ts'
import { createGame } from '../apps/web/server/payments/booking.ts'
import { apply } from '../apps/web/server/payments/engine.ts'
import { add } from '../apps/web/server/payments/engine-model.ts'
import { checkLimit, exposure, preview, sourceOf } from '../apps/web/server/payments/weekly-model.ts'
import { profile } from './wallet-fixture.ts'

const p = profile()
const actor = 'P02'
const now = Date.parse('2099-03-07T14:00:00Z')

function fixture(first = '2099-03-07') {
  const games = dates(first).map(day => {
    const game = createGame(p, 'P01')
    game.slot = { ...p.slot, startsAt: `${day}T17:00:00Z`, deadline: `${day}T16:00:00Z` }
    return game
  })
  const rule: WeeklyRule = {
    ...sourceOf(games[0], p), version: 1, status: 'active', skipped: [], recordedAt: new Date(now).toISOString(),
    first, from: '17:00', to: '20:00', mode: 'ask', monthly: '36.00', limit: '8.00',
  }
  return { games, rule }
}

test('the preview follows six local calendar days over a clock change and caps gross principal by month', () => {
  const { rule, games } = fixture('2027-03-06')
  assert.equal(dates('2027-02-29').length, 0)
  assert.match(dateLabel('2027-03-27', rule.timeZone), /GMT(?:\+0)?$/)
  assert.match(dateLabel('2027-04-03', rule.timeZone), /GMT\+1/)
  assert.equal(preview(rule, games, actor, null, now).weeks.filter(w => w.matches.length === 1).length, 6)
  assert.equal(maximum({ ...rule, monthly: '24.00' }), '40.00')
  assert.equal(maximum({ ...rule, monthly: '24.00' }, ['2027-04-03']), '32.00')
  assert.ok(validateTerms({ ...rule, from: '21:00' }))
  assert.ok(validateTerms({ ...rule, monthly: '15.200' }))
  assert.ok(validateTerms({ ...rule, monthly: '1e8' }))
})

test('six explicit decisions reconcile to 22.40, or 15.20 if the sixth reservation releases', () => {
  const { games, rule } = fixture()
  rule.skipped = [dates(rule.first)[4]]
  for (const i of [0, 1, 3, 5]) {
    apply(games[i].engine, { type: 'join', player: actor, limit: money(i === 1 ? '8.00' : '7.20') })
    for (const leg of games[i].engine.legs) {
      leg.status = i === 3 ? 'released' : 'paid'
      leg.verified = true
    }
  }
  games[3].engine.state = 'unfilled'
  games[3].engine.players[0].active = false
  assert.match(checkLimit(rule, games[2], games, actor, '9.00') ?? '', /up to 8.00/)
  assert.match(checkLimit(rule, games[4], games, actor, '7.20') ?? '', /skipped/)
  const total = () => display(games.reduce((sum, game) => sum + exposure(game, actor).paid, 0n))
  assert.equal(total(), '22.40')
  games[5].engine.legs[0].status = 'released'
  assert.equal(total(), '15.20')
  assert.equal(exposure(games[5], actor).reserved, 0n)
})

test('budget counts unknown transfers, queued amounts, gross charges and verified fees before any reimbursements', () => {
  const { games, rule } = fixture()
  rule.monthly = '15.20'
  const g = games[0]
  apply(g.engine, { type: 'join', player: actor, limit: money('8.00') })
  for (const leg of g.engine.legs) leg.status = 'unknown'
  assert.equal(exposure(g, actor).reserved, money('8.00'))
  assert.ok(checkLimit(rule, games[1], games, actor, '8.00'))
  assert.equal(checkLimit(rule, games[1], games, actor, '7.20'), undefined)
  for (const leg of g.engine.legs) leg.status = 'paid'
  const refund = add(g.engine, actor, 'refund', money('0.80'))
  const reverse = g.engine.legs.find(item => item.id === refund)
  assert.ok(reverse)
  reverse.status = 'paid'
  assert.ok(checkLimit(rule, games[1], games, actor, '8.00'))
  g.attempts.push({
    leg: g.engine.legs[0].id, hash: '', secret: '', signed: '', stage: 'done', next: 0,
    evidence: { status: 'paid', fee: 1n, sender: 'Success', receiver: 'Paid' },
  })
  assert.ok(checkLimit(rule, games[1], games, actor, '7.20'))
  const queue = games[2]
  queue.engine.players.push({ id: actor, basis: 0n, limit: money('7.20'), active: true, holds: [] })
  assert.equal(exposure(queue, actor).reserved, money('7.20'))
})

test('matching excludes other captains and venues, rejects overlaps and preserves a skipped date across changed times', () => {
  const { games, rule } = fixture()
  const [first, second] = games
  second.slot = { ...first.slot, startsAt: '2099-03-07T17:30:00Z', venue: 'Different venue' }
  apply(second.engine, { type: 'join', player: actor, limit: money('7.20') })
  assert.match(checkLimit(rule, first, games, actor, '7.20') ?? '', /overlaps/)
  assert.equal(preview(rule, games, actor, null, now).weeks[0].matches.length, 1)
  second.slot.venue = first.slot.venue
  second.owner = 'P04'
  assert.equal(preview(rule, games, actor, null, now).weeks[0].matches.length, 1)
  rule.skipped = [rule.first]
  first.slot.startsAt = '2099-03-07T18:15:00Z'
  assert.match(checkLimit(rule, first, games, actor, '7.20') ?? '', /skipped/)
})
