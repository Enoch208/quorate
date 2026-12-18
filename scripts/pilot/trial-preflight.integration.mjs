import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createGame } from '../../apps/web/server/payments/booking.ts'
import { players } from '../../apps/web/server/payments/config.ts'
import { encode } from '../../apps/web/server/payments/journal.ts'
import { probeKey } from '../../apps/web/server/payments/probe.ts'
import { service } from '../../apps/web/server/payments/service.ts'
import { load } from '../../apps/web/server/payments/store.ts'
import { playerInviteCode } from '../../apps/web/server/phone/team.ts'
import { db } from '../../tests/temporary-db.ts'
import { fixture } from '../reviewer/fixture.mjs'
import { offlineRPC } from '../reviewer/rpc-fixture.mjs'
import { profiles } from './device.mjs'
import { create, secret } from './files.mjs'
import { trialPreflight, trialProfiles } from './trial-preflight.mjs'

async function setup(t) {
  const f = fixture(t)
  f.source.database = 'postgres:///postgres'
  const { state, probe } = offlineRPC(t, f)
  state.accepted = 1
  state.opening = true
  const nodes = { V: f.source.nodes.V, P10: {
    key: state.device.pubkey, url: `http://127.0.0.1:${f.base + 25}`, token: secret(32),
  } }
  const file = create(`${f.root}/device.json`, { origin: 'https://pilot.invalid:8744', phoneOrigin: 'https://pilot.invalid:8743' })
  const inventory = { practice: true, mode: 'operator', timeZone: 'UTC', resource: 'Trial', endsAt:
    new Date(Date.parse(f.source.slot.startsAt) + 3600000).toISOString() }
  const pair = profiles(f.root, file, f.source, { slot: f.source.slot, inventory }, nodes)
  const judge = create(`${f.root}/judge.json`, {
    ...f.source, inventory, judge: { origin: 'https://live.example.org', dailyGames: 4 },
  })
  const group = trialProfiles({
    QUORATE_FIBER_CONFIG: pair.venuePath, QUORATE_PRACTICE_CONFIG: pair.practicePath, QUORATE_JUDGE_CONFIG: judge,
  })
  const { venue } = group
  const original = globalThis.fetch
  const calls = new Set()
  const fault = {}
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const { method, id, jsonrpc } = JSON.parse(init.body)
    calls.add(method)
    if (method === 'list_peers') {
      assert.equal(new URL(url).origin, venue.nodes.V.url)
      return Response.json({ id, jsonrpc, result: { peers: players.filter(a => a !== fault.offline)
        .map(actor => ({ pubkey: venue.nodes[actor].key })) } })
    }
    if (fault.down && new URL(url).origin === venue.nodes[fault.down].url) throw new Error('private-canary')
    const result = await (await original(url, init)).json()
    for (const c of result.result.channels ?? []) {
      const player = c.pubkey === venue.nodes.V.key
      const role = players.find(actor => player ? new URL(url).origin === venue.nodes[actor].url : venue.nodes[actor].key === c.pubkey)
      if (role === fault.outbound) c[player ? 'local_balance' : 'remote_balance'] = '0x2'
      if (role === fault.reverse) c[player ? 'remote_balance' : 'local_balance'] = '0x2'
      if (role === fault.duplicate) c.channel_outpoint = probe.outpoint
      if (role === fault.pending) {
        c.pending_tlcs.push({ id: '0x1', expiry: '0x10000', payment_hash: `0x${'b'.repeat(64)}`,
          amount: '0x7', forwarding_channel_id: null, forwarding_tlc_id: null,
          status: player ? { Outbound: 'Committed' } : { Inbound: 'Committed' } })
        c[player ? 'offered_tlc_balance' : 'received_tlc_balance'] = '0x7'
      }
    }
    return Response.json(result)
  })
  t.after(() => assert.deepEqual([...calls].sort(), ['list_channels', 'list_peers', 'node_info']))
  const audit = () => trialPreflight({
    begin: (mode, fn) => db.begin(mode, async tx => {
      const [settings] = await tx`SELECT current_setting('transaction_read_only') AS locked,
        current_setting('transaction_isolation') AS isolation`
      assert.equal(settings.locked, 'on')
      assert.equal(settings.isolation, 'repeatable read')
      return fn(tx)
    }),
  }, group)
  const key = probeKey(venue)
  const proof = JSON.stringify({ snapshots: [probe] })
  await db`INSERT INTO q_probes(pool,data,passed) VALUES(${key},${proof},true)`
  await db`INSERT INTO q_workers VALUES(${venue.pool},now(),true)`
  return { audit, group, key, fault, inventory }
}

test('only an empty, attested current slot with nine separate game codes and a connected phone passes', async t => {
  const { audit, group, key, fault, inventory } = await setup(t)
  const { venue: p, practice, judge } = group
  const { venue, deadline, startsAt } = practice.slot
  const before = await audit()
  assert(before.infrastructureReady && !before.readyForInvitations)
  assert.equal(before.calendar, 'no-offer')
  const { offer } = await service(db, p, 'V', null, {
    action: 'offer', venue, resource: 'Private pitch', timeZone: 'UTC', startsAt, deadline, endsAt: inventory.endsAt,
  })
  assert.equal((await audit()).calendar, 'awaiting-captain')
  const { game } = await service(db, p, 'P01', null, { action: 'publish', offer })
  const { id, version } = game
  assert.equal((await audit()).calendar, 'block-on-calendar')
  const calendarReference = 'Private-Hold-1'
  const { game: leased } = await service(db, p, 'V', id, { action: 'grant', id, version, calendarReference, attested: true })
  const original = await load(db, p)
  const ready = await audit()
  assert.equal(ready.readyForInvitations, true)
  assert(ready.distinctGameCodes)
  assert.equal(ready.channels.managedReady, 9)
  assert.equal(ready.channels.browserWallet, 'ready')
  assert.deepEqual(await load(db, p), original)
  for (const value of [offer, id, p.pool, p.phoneOrigin, calendarReference, p.nodes.V.key, p.codes.P10, 'P01',
    playerInviteCode(p, id, 'P01'), venue, 'private-canary']) assert(!JSON.stringify(ready).includes(value))

  await db`INSERT INTO q_weekly_rules(pool,actor,revision,operation,data) VALUES
    (${practice.pool}, 'P03', 1, 'save', '{}'), (${p.pool}, 'P10', 1, 'save', '{}')`
  assert((await audit()).readyForInvitations)
  await db`INSERT INTO q_weekly_rules(pool,actor,revision,operation,data) VALUES (${p.pool}, 'P03', 1, 'revoke', '{}')`
  assert.deepEqual((await audit()).blockers, ['managed-seat-has-weekly-schedule'])
  await db`DELETE FROM q_weekly_rules WHERE pool=${p.pool}`
  await db`UPDATE q_workers SET heartbeat = now() - interval '1 minute' WHERE pool=${p.pool}`
  await db`UPDATE q_probes SET passed=false WHERE pool=${key}`
  assert.deepEqual((await audit()).blockers, ['worker', 'channel-probe'])
  await db`UPDATE q_workers SET heartbeat=now() WHERE pool=${p.pool}`
  await db`UPDATE q_probes SET passed=true WHERE pool=${key}`
  Object.assign(fault, { offline: 'P10', outbound: 'P02', reverse: 'P03', pending: 'P04' })
  const bad = await audit()
  assert(!bad.readyForInvitations && !bad.infrastructureReady)
  assert.equal(bad.channels.browserWallet, 'disconnected')
  assert.deepEqual(bad.channels.managedIssues, ['check-limits-and-outbound', 'check-return-capacity', 'pending-transfer'])
  for (const k of Object.keys(fault)) delete fault[k]
  fault.duplicate = 'P05'
  assert.deepEqual((await audit()).blockers, ['channels'])
  delete fault.duplicate

  const refund = createGame(practice, 'P01')
  refund.engine.state = 'cancelled'
  refund.engine.legs.push({ kind: 'compensation', amount: 720000000n, status: 'new' })
  await db`INSERT INTO q_games(id,pool,slot,data) VALUES(${refund.id},${practice.pool},${secret()},${encode(refund)})`
  fault.down = 'P10'
  const due = await audit()
  assert.equal(due.outstanding.practice.dueTestCKB, '7.20')
  assert.equal(due.outstanding.practice.refundsDue, 1)
  assert.deepEqual(due.blockers, ['channels', 'outstanding-returns'])
  assert(!JSON.stringify(due).includes('private-canary'))
  fault.down = 'V'
  const down = await audit()
  assert.equal(down.channels.browserWallet, 'venue-unavailable')
  assert.equal(down.probe, null)
  assert.equal(down.outstanding.practice.dueTestCKB, '7.20')
  delete fault.down
  assert.deepEqual((await audit()).blockers, ['outstanding-returns'])
  // Alter only the simulated receipt, without a matching payment posting.
  refund.engine.legs[0].status = 'paid'
  await db`UPDATE q_games SET data=${encode(refund)} WHERE id=${refund.id}`
  const inconsistent = await audit()
  assert.equal(inconsistent.recordsMatch, false)
  assert.deepEqual(inconsistent.blockers, ['payment-records'])
  assert.equal(inconsistent.readyForInvitations, false)
  const judgeGame = createGame(judge, 'P01')
  judgeGame.judgeSession = secret(32)
  await db`INSERT INTO q_games(id,pool,slot,data) VALUES(${judgeGame.id},${judge.pool},${secret()},${encode(judgeGame)})`
  assert((await audit()).blockers.includes('other-game-active'))

  await service(db, p, 'P02', id, { action: 'join', id, version: leased.version, limit: '7.20' })
  const joined = await audit()
  assert.equal(joined.calendar, 'trial-already-started')
  assert.equal(joined.outstanding.venue.pendingHolds, 1)
  await db`UPDATE q_venue_slots SET granted_at=granted_at - interval '1 second' WHERE game=${id}`
  await assert.rejects(audit())
})
