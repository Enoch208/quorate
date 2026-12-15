import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { testnetChain } from '../apps/web/server/fiber/rpc.ts'
import { health, start as startDemo, stop } from '../apps/web/server/maintenance/index.ts'
import { availableForRegistration } from '../apps/web/server/payments/standing-log.ts'
import { prepare, register } from '../apps/web/server/payments/standing-setup.ts'
import { standingStatus } from '../apps/web/server/payments/standing-status.ts'
import { fleet } from './maintenance-fixture.ts'
import { owner, setup, start, terms } from './standing-fixture.ts'
import { db } from './temporary-db.ts'
import { profile } from './wallet-fixture.ts'

test('status CLI works before and after HTTPS pinning without any private worker credentials', async t => {
  const dir = mkdtempSync('/tmp/quorate-registration-')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const p = profile()
  const nodes = Object.fromEntries(Object.entries(p.nodes).map(([id, node], i) =>
    [id, { key: `02${node.key}`, url: `http://127.0.0.1:${8000 + i}` }]))
  const inventory = { mode: 'operator', resource: 'North', timeZone: 'UTC', practice: true,
    endsAt: new Date(Date.parse(p.slot.startsAt) + 3600000).toISOString() }
  const source = `${dir}/source.json`
  const target = `${dir}/weekly`
  writeFileSync(source, JSON.stringify({
    chain: testnetChain, key: p.key.toString('hex'), database: 'postgres:///postgres',
    codes: p.codes, nodes, slot: p.slot, inventory,
  }), { mode: 0o600 })
  const script = fileURLToPath(new URL('../apps/web/server/payments/standing-setup.ts', import.meta.url))
  const check = (file: string) => JSON.parse(execFileSync(process.execPath, [script, 'status'], {
    env: {
      NODE_ENV: 'test', QUORATE_FIBER_CONFIG: `${target}/${file}`,
      PGHOST: process.env.PGHOST, PGPORT: process.env.PGPORT, PGUSER: process.env.PGUSER,
    }, encoding: 'utf8',
  }))
  await prepare(source, target, owner, 'https://weekly.example:8446')
  const counts = { actor: owner, workerOnline: false, occurrences: 0, dispatches: 0 }
  assert.deepEqual(check('registration.json'), { ...counts, approval: 'key-required' })
  const key = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey
  writeFileSync(`${dir}/public-key`, key.export({ format: 'der', type: 'spki' }).toString('base64url'))
  register(target, `${dir}/public-key`)
  assert.deepEqual(check('profile.json'), { ...counts, approval: 'signature-required' })
})

test('read-only standing status distinguishes pinning, approval, worker availability and dispatch attempts', async t => {
  const { p, signed, save, drain, w } = await setup(t)
  assert(p.standing)
  const summary = { actor: owner, workerOnline: true, occurrences: 0, dispatches: 0 }
  const registration = { ...p, standing: { actor: owner, origin: p.standing.origin } }
  await assert.rejects(standingStatus(db, { ...p, standing: undefined }), /dedicated/)
  assert.deepEqual(await standingStatus(db, registration), { ...summary, approval: 'key-required' })
  assert.deepEqual(await standingStatus(db, p), { ...summary, approval: 'signature-required' })
  await save(await signed('save', { terms }))
  assert.deepEqual(await standingStatus(db, p), { ...summary, approval: 'active' })
  assert.equal((await standingStatus(db, registration)).approval, 'wallet-conflict')
  assert.equal(w.calls.size, 0)
  await drain()
  await save(await signed('pause'))
  assert.equal((await standingStatus(db, p)).approval, 'paused')
  await save(await signed('revoke'))
  await db`UPDATE q_workers SET ready=false WHERE pool=${p.pool}`
  assert.deepEqual(await standingStatus(db, p), {
    actor: owner, approval: 'revoked', workerOnline: false, occurrences: 1, dispatches: 2,
  })
  assert.equal(w.calls.size, 2)
})

test('standing status rejects a changed signature or journal revision and detects expiry', async t => {
  const { p, signed, save } = await setup(t)
  await save(await signed('save', { terms }))
  t.mock.timers.setTime(start(5) + 86_400_000)
  assert.equal((await standingStatus(db, p)).approval, 'expired')
  assert(p.standing)
  const changed = { ...p, standing: { ...p.standing, origin: 'https://other.example' } }
  assert.equal((await standingStatus(db, changed)).approval, 'unverified')
  await db`UPDATE q_standing_authority SET revision=revision+1 WHERE pool=${p.pool}`
  assert.equal((await standingStatus(db, p)).approval, 'unverified')
})

test('a stopped practice pool cannot supply a wallet for a signed weekly plan', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: start(0) })
  const demo = await fleet(db)
  const wallet = demo.p.nodes[owner].key
  const weekly = await setup(t, wallet)
  assert(await availableForRegistration(db, wallet))
  const approval = await weekly.signed('save', { terms })
  await startDemo(demo.ctx, 'demo-before-weekly', 'A')
  await stop(db, demo.p.pool)
  assert(!await availableForRegistration(db, wallet))
  assert.equal((await standingStatus(db, weekly.p)).approval, 'wallet-conflict')
  await assert.rejects(weekly.save(approval), /different registration/)
  await weekly.drain()
  assert.equal(weekly.w.calls.size, 0)
  assert.equal((await db`SELECT wallet FROM q_standing_authority WHERE wallet=${wallet}`).length, 0)
})

test('weekly wallet history blocks a new demo even after owner revocation', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: start(0) })
  const demo = await fleet(db)
  const wallet = demo.p.nodes.V.key
  const weekly = await setup(t, wallet)
  await weekly.save(await weekly.signed('save', { terms }))
  await weekly.save(await weekly.signed('revoke'))
  assert(!await availableForRegistration(db, wallet))
  assert.equal((await health(demo.ctx)).reason, 'STANDING_WALLET')
  await assert.rejects(startDemo(demo.ctx, 'weekly-before-demo', 'A'), /STANDING_WALLET/)
  assert.equal((await db`SELECT pool FROM q_demo_pools WHERE pool=${demo.p.pool}`).length, 0)
})

test('an older conflicting wallet registration cannot dispatch but its owner can still revoke', async t => {
  const { p, signed, save, drain, w } = await setup(t)
  await save(await signed('save', { terms }))
  await db`INSERT INTO q_demo_bindings(identity) VALUES(${p.nodes[owner].key})`
  assert.equal((await standingStatus(db, p)).approval, 'wallet-conflict')
  await drain()
  assert.equal(w.calls.size, 0)
  await save(await signed('pause'))
  await assert.rejects(save(await signed('resume')), /different registration/)
  const result = await save(await signed('revoke'))
  assert.equal(result.weekly?.rule?.status, 'revoked')
})

test('a simultaneous demo enrolment and signed rule for the same wallet have exactly one winner', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: start(0) })
  const demo = await fleet(db)
  const wallet = demo.p.nodes[owner].key
  const weekly = await setup(t, wallet)
  const approval = await weekly.signed('save', { terms })
  const outcomes = await Promise.allSettled([
    startDemo(demo.ctx, 'weekly-and-demo', 'A'),
    weekly.save(approval),
  ])
  assert.equal(outcomes.filter(row => row.status === 'fulfilled').length, 1)
  const failure = outcomes.find(row => row.status === 'rejected')
  assert.match(failure?.reason.message ?? '', /STANDING_WALLET|different registration/)
  const rows = await db`SELECT wallet FROM q_standing_authority WHERE wallet=${wallet}
    UNION ALL SELECT identity FROM q_demo_bindings WHERE identity=${wallet}`
  assert.equal(rows.length, 1)
})
