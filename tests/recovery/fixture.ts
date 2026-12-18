import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { display, game, paidGame } from '../../packages/domain/booking.ts'
import { digest, players } from '../../apps/web/server/payments/config.ts'
import { latest, transfer } from '../../apps/web/server/payments/journal.ts'
import { service } from '../../apps/web/server/payments/service.ts'
import { load, tick } from '../../apps/web/server/payments/store.ts'
import { db } from '../temporary-db.ts'
import { profile, wallets } from '../wallet-fixture.ts'
import { type Fault, runWorker } from './process.ts'

async function prepare(refunds: boolean) {
  const p = profile()
  p.slot.venue += p.pool.slice(0, 16)
  const w = wallets()
  await db`INSERT INTO q_workers VALUES(${p.pool},now(),true)`
  await service(db, p, 'P01', null, { action: 'create' })
  const [{ id }] = await load(db, p)
  const read = async () => (await load(db, p, id))[0]
  const act = async (actor: string, action: 'join' | 'close' | 'confirm' | 'claim', limit?: bigint) => {
    const { version } = await read()
    await service(db, p, actor, id, { id, version, action, limit: limit ? display(limit) : undefined })
  }
  const drain = async () => {
    for (let i = 0; i < 200; i++) if (!await tick(db, p, w.port, id)) return
    throw new Error('Setup did not settle.')
  }
  const first = refunds ? players.slice(0, paidGame.before.size) : players
  for (const player of first) await act(player, 'join', refunds ? paidGame.before.share : game.share)
  await drain()
  await act('P01', 'close')
  if (refunds) {
    await drain()
    await act('V', 'confirm')
    for (const player of players.slice(first.length)) {
      await act(player, 'join', game.share)
      await drain()
    }
    await act('V', 'confirm')
    for (const player of first) await act(player, 'claim')
  }
  return { w, p, id, read, act }
}

async function reconcile({ w, id, read }: Awaited<ReturnType<typeof prepare>>, refunds: boolean) {
  const g = await read()
  assert.equal(g.engine.state, 'booked')
  assert(g.reference && !g.lease && !w.holds.size && !w.released.size)
  const rows = await db`SELECT hash,leg,payer,recipient,principal FROM q_payments WHERE game=${id}`
  const expected = refunds ? 34 : 10
  for (const count of [g.attempts.length, g.engine.legs.length, w.calls.size, w.paid.size, rows.length])
    assert.equal(count, expected)
  const seen = new Set<string>()
  let collected = 0n
  let returned = 0n
  for (const leg of g.engine.legs) {
    const a = latest(g, leg)
    assert(a?.verified && a.stage === 'done' && leg.status === 'paid' && a.evidence)
    assert(!seen.has(a.hash))
    seen.add(a.hash)
    const t = transfer(leg, a)
    assert.deepEqual(w.paid.get(a.hash), t)
    assert.deepEqual(a.evidence, await w.port.observe(t))
    assert.equal(a.evidence.fee, 0n)
    const r = rows.find(row => row.hash === a.hash)
    assert(r && r.leg === leg.id && r.payer === t.from && r.recipient === t.to && BigInt(r.principal) === t.amount)
    if (t.to === 'V') collected += t.amount
    else returned += t.amount
  }
  assert.equal(collected, refunds ? paidGame.gross : game.total)
  assert.equal(returned, refunds ? paidGame.returned : 0n)
  const totals = await db`SELECT account,sum(amount) AS net FROM q_postings WHERE game=${id} GROUP BY account`
  assert.equal(totals.length, players.length + 1)
  for (const actor of ['V', ...players]) {
    const net = BigInt(totals.find(r => r.account === actor)?.net)
    assert.equal(net, actor === 'V' ? game.total : -game.share)
    if (actor === 'V') continue
    const due = refunds && players.indexOf(actor) < paidGame.before.size ? paidGame.credit : 0n
    const receipts = rows.filter(r => r.recipient === actor)
    assert.equal(receipts.length, due ? 1 : 0)
    assert.equal(BigInt(receipts[0]?.principal ?? 0), due)
    assert.equal(rows.filter(r => r.payer === actor).reduce((n, r) => n + BigInt(r.principal), 0n), game.share + due)
  }
  return { transfers: rows.length, collected: display(collected), returned: display(returned), retained: display(collected - returned) }
}

export async function interrupt(fault: Fault) {
  const refunds = fault === 'three-refunds'
  const fixture = await prepare(refunds)
  const { w, p, id, read, act } = fixture
  const original = await read()
  const attempts = original.attempts.map(a => [a.leg, a.hash])
  const decisions = original.engine.legs.map(l => l.decision)
  await runWorker(p, id, w, fault)
  const stopped = Date.now()
  const partial = await read()
  const postings = await db`SELECT payer,recipient,principal FROM q_payments WHERE game=${id}`
  const total = [...w.paid.values()].reduce((n, t) => n + (t.to === 'V' ? t.amount : -t.amount), 0n)
  const recovered = 3n * paidGame.credit
  const due = refunds ? paidGame.returned - recovered : 0n
  assert.equal(postings.length, refunds ? 29 : 0)
  assert.equal(total, refunds ? paidGame.gross - recovered : fault === 'lost-reply' ? game.share : 0n)
  assert.equal(w.paid.size, refunds ? 29 : fault === 'lost-reply' ? 1 : 0)
  if (!refunds) assert.equal(w.holds.size, players.length - w.paid.size)
  const receipts = postings.filter(row => row.payer === 'V')
  assert.equal(new Set(receipts.map(r => r.recipient)).size, refunds ? 3 : 0)
  const owed = partial.engine.legs.filter(l => l.kind === 'refund' && l.status !== 'paid')
  assert.equal(owed.reduce((n, l) => n + l.amount, 0n), due)
  const dispatched = partial.attempts.find(a => a.stage === 'settle')
  if (refunds) {
    assert(!partial.lease && owed.length === 5)
    assert.equal(partial.engine.state, 'booked')
    for (const receipt of receipts) assert.equal(BigInt(receipt.principal), paidGame.credit)
  } else {
    assert(partial.lease && dispatched)
    assert.equal(partial.engine.state, 'settling')
    assert.equal(w.paid.has(dispatched.hash), fault === 'lost-reply')
  }
  const checkpoint = {
    balance: display(total), walletTransfers: w.paid.size, recorded: postings.length,
    refunds: receipts.length, outstanding: owed.length, due: display(due),
  }
  return async () => {
    if (partial.lease) await wait(Math.max(0, partial.lease.until - Date.now() + 10))
    await db`UPDATE q_workers SET heartbeat=now() WHERE pool=${p.pool}`
    const reads = await runWorker(p, id, w)
    if (dispatched) assert(reads.has(dispatched.hash))
    const restored = await read()
    assert.deepEqual(restored.attempts.map(a => [a.leg, a.hash]), attempts)
    assert.deepEqual(restored.engine.legs.map(l => l.decision), decisions)
    if (!refunds) {
      assert.equal(restored.engine.state, 'funded')
      await act('V', 'confirm')
    }
    const final = await reconcile(fixture, refunds)
    const receipt = (await service(db, p, 'P01', id)).game
    assert(receipt && receipt.totals.owed === '0.00' && receipt.totals.received === final.returned)
    return { run: digest(id).slice(0, 12), fault, stopped: new Date(stopped).toISOString(), checkpoint, final,
      recoveryMs: Date.now() - stopped }
  }
}
