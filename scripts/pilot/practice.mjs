import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { display, football, pitch } from '../../packages/domain/booking.ts'
import { deviceJournal, registered } from '../../apps/web/server/device/records.ts'
import { digest, identify, login, players, readProfile, switchRole } from '../../apps/web/server/payments/config.ts'
import { check, latest } from '../../apps/web/server/payments/journal.ts'
import { eligible, terminal } from '../../apps/web/server/payments/engine-model.ts'
import { service } from '../../apps/web/server/payments/service.ts'
import { connect, load, operating } from '../../apps/web/server/payments/store.ts'
import { json } from './files.mjs'

const team = players.filter(id => id !== 'P10')
const share = football[0].share
const roleLimit = id => team.slice(0, 7).includes(id) ? football[2].share : share
const maximum = display(team.reduce((total, id) => total + roleLimit(id), 0n))
const done = message => ({ message, done: true })
const pending = message => ({ message, done: false })

export function practiceReference(g) {
  return digest(JSON.stringify([g.pool, g.id, g.slot])).slice(0, 20)
}

function verifyRoster(p, g) {
  const { players: roster, legs } = g.engine
  assert([9, 10].includes(roster.length))
  assert.deepEqual(roster.map(x => x.id).sort(), players.slice(0, roster.length))
  for (const player of roster) {
    const holds = legs.filter(l => l.player === player.id && l.kind === 'hold')
    assert(player.limit === roleLimit(player.id))
    assert.deepEqual(holds.map(l => l.id), player.holds)
    assert.equal(holds.reduce((sum, l) => sum + l.amount, 0n), player.limit)
    for (const leg of holds) check(p, g, leg, latest(g, leg))
  }
}

function verifyCollection(g) {
  const paid = g.engine.legs.filter(l => l.kind === 'hold' && l.status === 'paid')
  assert.deepEqual(paid.map(l => l.player).sort(), players)
  for (const leg of paid) {
    const a = latest(g, leg)
    assert(leg.amount === share && leg.decision === 'settle' && a.sent && a.verified)
    assert(a.evidence?.status === 'paid' && a.evidence.sender === 'Success' && a.evidence.receiver === 'Paid' && a.evidence.fee === 0n)
    if (leg.player === 'P10') assert(a.approval?.status === 'approved')
  }
}

export async function practiceStep(db, p, id, desk, action, reference) {
  assert(p.device && p.phoneOrigin && p.walletOrigin && p.practiceDigest && p.inventory?.practice === true)
  assert(!p.judge && !p.standing && !p.operatorDesk && desk?.endsWith('.practice') && identify(p, desk, true) === 'P01')
  const [g] = await load(db, p, id)
  assert(g && g.id === id && g.pool === p.pool && g.owner === 'P01' && !g.judgeSession && !g.standing)
  assert(g.slot.inventory?.practice === true && g.inventory?.practice === true && g.slot.total === display(pitch))
  const { engine, version } = g
  assert(!engine.combine && !engine.replacement && !engine.reduced && !engine.exactEight && !engine.transfers?.length)
  if (action === 'status') {
    const phone = (await service(db, p, 'P10', id)).game
    return done(`Practice ${practiceReference(g)} · ${g.slot.startsAt} · ${phone.count} players · P10 · ${phone.status}`)
  }
  assert(['team', 'book', 'refund'].includes(action) && reference === practiceReference(g))
  assert(await operating(db, p.pool))
  const act = async (actor, command) => {
    const session = switchRole(p, desk, actor, true)
    assert(session && actor !== 'P10' && identify(p, session, true) === actor)
    await service(db, p, actor, id, { action: command, id, version }, session)
  }
  const { state, legs } = engine
  if (g.lease) return pending('Checking the latest payment.')
  if (action === 'team') {
    assert(state === 'open' && Date.now() < Date.parse(g.slot.deadline))
    if (!engine.players.length) {
      const view = await service(db, p, 'P01', id, undefined, desk)
      const review = view.game?.practiceLineup
      assert(review && review.maximum === maximum && review.share === display(share))
      assert.deepEqual(review.groups.flatMap(group => group.accounts.map(account => [account, group.limit])),
        team.map(account => [account, display(roleLimit(account))]))
      await service(db, p, 'P01', id, { action: 'practiceLineup', game: id, accepted: true, approval: review.approval, version }, desk)
      return pending(`Checking up to ${maximum} test CKB in holds for nine practice players.`)
    }
    verifyRoster(p, g)
    const count = eligible(engine).filter(x => team.includes(x.id)).length
    assert(engine.players.every(x => x.active))
    return count === team.length ? done('All nine players are ready. Join as P10 on your phone.') :
      pending(`${count} of nine practice players are ready.`)
  }
  verifyRoster(p, g)
  if (action === 'book') {
    assert(['open', 'settling', 'funded', 'booked'].includes(state))
    if (state === 'open') {
      assert(Date.now() < Date.parse(g.slot.deadline) && engine.players.every(x => x.active))
      if (eligible(engine).length !== players.length) return pending('Waiting for all ten holds, including approval on the phone.')
      const captain = (await service(db, p, 'P01', id)).game
      if (!captain.canClose) return pending('Checking the holds with both wallets.')
      assert(captain.price === display(share) && captain.count === players.length)
      assert(legs.every(l => {
        const a = latest(g, l)
        return l.kind === 'hold' && l.status === 'held' && a.sent && a.verified && a.evidence?.status === 'held' &&
          a.evidence.fee === 0n && (l.player !== 'P10' || a.approval?.status === 'approved')
      }))
      await act('P01', 'close')
      return pending(`Joining has closed. Collecting ${display(share)} test CKB per player.`)
    }
    if (state === 'settling' || !legs.every(terminal)) return pending('Checking payments and releasing unused holds.')
    verifyCollection(g)
    if (state === 'funded') await act('V', 'confirm')
    return done('The practice pitch is booked. Open your receipt on the phone.')
  }
  assert(['booked', 'cancelled'].includes(state))
  verifyCollection(g)
  if (state === 'booked') {
    assert(engine.players.every(x => x.basis === share) && legs.every(terminal))
    await act('V', 'cancel')
    return pending('Practice booking cancelled. Each player is owed their share.')
  }
  const refunds = legs.filter(l => l.kind !== 'hold')
  assert.deepEqual(refunds.map(l => l.player).sort(), players)
  assert(refunds.every(l => l.kind === 'compensation' && l.amount === share))
  const managed = refunds.filter(l => team.includes(l.player))
  const due = managed.find(l => l.status === 'new' && !latest(g, l))
  if (due) await act(due.player, 'claim')
  if (!managed.every(l => l.status === 'paid' && latest(g, l)?.evidence?.status === 'paid'))
    return pending('Checking refunds for the nine practice players.')
  const phone = (await service(db, p, 'P10', id)).game
  return done(`Nine practice players received their refunds. P10 · ${phone.status}.`)
}

async function run([action = 'status', reference, ...extra]) {
  assert(process.env.QUORATE_ENABLE_TESTNET === '1' && process.env.Q === '/pilot' && !extra.length)
  const root = '/pilot/device/user'
  const p = readProfile(`${root}/profile.json`)
  const desk = login(p, json(`${root}/codes.json`).practiceCode, true)
  const journal = deviceJournal(`${root}/device.json`)
  const db = connect(p.database)
  try {
    const { nodes } = registered(journal)
    assert.deepEqual(p.nodes.P10, nodes.P10)
    assert.deepEqual(p.nodes.V, nodes.V)
    const invitation = () => journal.db.prepare('SELECT invitation FROM onboarding WHERE id=1').get()?.invitation
    const id = invitation()
    assert(typeof id === 'string' && /^[a-f0-9]{48}$/.test(id))
    let last = ''
    const end = Date.now() + 15 * 60_000
    while (Date.now() < end) {
      assert(invitation() === id)
      const result = await practiceStep(db, p, id, desk, action, reference)
      if (result.message !== last) process.stdout.write(`${result.message}\n`)
      if (result.done) return
      last = result.message
      await wait(1000)
    }
    process.stderr.write('The check timed out. Review the original game before continuing.\n')
    process.exitCode = 2
  } finally {
    journal.db.close()
    await db.end()
  }
}

if (import.meta.main) run(process.argv.slice(2)).catch(() => {
  process.stderr.write('Practice paused. Check the invitation, wallet connections and receipt before continuing.\n')
  process.exitCode = 1
})
