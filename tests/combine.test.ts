import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CombineCommand, CombineOperation } from '../apps/web/lib/combine.ts'
import { createGame, render } from '../apps/web/server/payments/booking.ts'
import { changeCombine, decorateCombine } from '../apps/web/server/payments/combine.ts'
import { phoneCommand } from '../apps/web/server/phone/access.ts'
import { profile } from './wallet-fixture.ts'

function proposal() {
  const p = profile()
  p.inventory = {
    mode: 'operator', practice: true, resource: 'North', timeZone: 'Europe/London',
    endsAt: new Date(Date.parse(p.slot.startsAt) + 3600000).toISOString(),
  }
  p.slot.inventory = p.inventory
  const g = createGame(p, 'P01')
  const request = (operation: CombineOperation): CombineCommand =>
    ({ action: 'combine', operation, game: g.id, version: g.version })
  function act(actor: string, operation: CombineOperation) {
    changeCombine(g, actor, request(operation), true)
    g.version++
  }
  return { g, request, act }
}

test('no cross-group duplicate, expired proposal, stale vote or private roster in public view', () => {
  const { g, request, act } = proposal()
  assert.throws(() => act('V', 'start'))
  assert.throws(() => act('P02', 'start'))
  act('P01', 'start')
  const stale = request('six')
  assert.throws(() => act('P10', 'lead'))
  act('P05', 'lead')
  assert.throws(() => changeCombine(g, 'P03', stale, true))
  assert.throws(() => changeCombine(g, 'P03', request('six'), true, Date.parse(g.slot.deadline)))
  act('P02', 'four')
  assert.throws(() => act('P02', 'six'))
  assert.throws(() => act('P02', 'approve'))
  const offered = decorateCombine(g, 'P03', render(g, 'P03', Date.now(), true))
  assert.deepEqual(offered.combine?.operations, ['six', 'four'])
  assert.doesNotMatch(JSON.stringify(offered.combine), /P0[125]|members|fixture/)
  g.slot.venue = 'Another venue'
  assert.throws(() => act('P03', 'six'))
})

test('decline before funding restores the original offer and later proposals require fresh consent', () => {
  const { g, act } = proposal()
  act('P01', 'start')
  act('P02', 'lead')
  act('P03', 'four')
  const first = g.engine.combine?.six.id
  act('P02', 'decline')
  assert.equal(decorateCombine(g, 'V', render(g, 'V', Date.now(), true)).inventory?.canGrant, true)
  assert.equal(g.engine.legs.length, 0)
  act('P01', 'start')
  assert.notEqual(first, g.engine.combine?.six.id)
  assert.equal(g.engine.combine?.four, undefined)
  assert.equal(g.engine.combine?.six.approved, false)
})

test('a phone can only opt in or out of the scoped game, never vote or lead', () => {
  const { g, request } = proposal()
  assert.deepEqual(phoneCommand(request('four'), g.id), request('four'))
  assert.throws(() => phoneCommand(request('four'), 'f'.repeat(48)))
  assert.throws(() => phoneCommand(request('approve'), g.id))
  assert.throws(() => phoneCommand(request('lead'), g.id))
  assert.throws(() => phoneCommand({ ...request('four'), limit: '7.20' }, g.id))
})
