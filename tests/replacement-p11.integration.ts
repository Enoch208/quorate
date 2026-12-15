import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Command } from '../apps/web/lib/testnet.ts'
import { testnetChain } from '../apps/web/server/fiber/index.ts'
import {
  channelPlayers, digest, identify, identities, login, players, readProfile, switchRole,
} from '../apps/web/server/payments/config.ts'
import { transfer } from '../apps/web/server/payments/journal.ts'
import { service } from '../apps/web/server/payments/service.ts'
import { load, tick } from '../apps/web/server/payments/store.ts'
import { db, reconnect } from './temporary-db.ts'
import { profile, wallets } from './wallet-fixture.ts'

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'quorate-substitute-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'fixture.json')
  const { key, codes, slot } = profile()
  const node = (actor: string, i: number) => ({
    key: `02${digest(actor)}`, url: `http://127.0.0.1:${17000 + i}`, token: digest(`token-${actor}`),
  })
  const nodes = Object.fromEntries(identities.map((actor, i) => [actor, node(actor, i)]))
  const extra = { nodes: { ...nodes, P11: node('P11', 11) }, codes: { ...codes, P11: digest('code-P11') } }
  const practice = {
    operatorDesk: undefined, practiceDigest: digest('practice'), slot,
    inventory: {
      resource: 'P11 pitch', mode: 'operator', timeZone: 'Europe/London', practice: true,
      endsAt: new Date(Date.parse(slot.startsAt) + 3600000).toISOString(),
    },
  }
  const read = (patch: object = {}) => {
    writeFileSync(path, JSON.stringify({
      key: key.toString('hex'), database: 'postgres:///test', chain: testnetChain,
      nodes, codes, walletOrigin: 'http://127.0.0.1:18540', operatorDesk: true, ...patch,
    }), { mode: 0o600 })
    return readProfile(path)
  }
  return { nodes, codes, extra, practice, read }
}

test('optional substitute uses separate funds and access in operator and practice profiles', t => {
  const { nodes, codes, extra, practice, read } = setup(t)
  const ordinary = read()
  const operator = read(extra)
  assert.notEqual(ordinary.pool, operator.pool)
  assert.deepEqual(channelPlayers(ordinary), players)
  assert.deepEqual(channelPlayers(operator), [...players, 'P11'])
  assert.equal(players.length, 10)
  assert.equal(login(ordinary, 'code-P11'), null)
  const session = login(operator, 'code-P11')
  assert(session)
  assert.equal(identify(operator, session), 'P11')
  assert.equal(identify(ordinary, session), null)
  const local = read({ ...practice, ...extra })
  const desk = login(local, 'practice', true)
  assert(desk)
  const switchTo = switchRole(local, desk, 'P11', true)
  assert(switchTo)
  assert.equal(identify(local, switchTo, true), 'P11')
  assert.equal(identify(local, switchTo, false), null)
  const basic = read(practice)
  const basicDesk = login(basic, 'practice', true)
  assert(basicDesk)
  assert.equal(switchRole(basic, basicDesk, 'P11', true), null)
  for (const patch of [
    { codes }, { nodes }, { codes: { ...codes, P11: codes.P10 } },
    { nodes: { ...nodes, P11: { ...extra.nodes.P11, key: nodes.P10.key } } },
    { nodes: { ...nodes, P11: { ...extra.nodes.P11, url: `${nodes.P10.url}/` } } },
    { operatorDesk: undefined, slot: practice.slot },
    { ...practice, practiceDigest: extra.codes.P11 },
  ]) assert.throws(() => read({ ...extra, ...patch }))
})

test('P11 replaces a paid seat in a full game, with a distinct P10 approval and ten seats throughout', async t => {
  const { read, extra, practice } = setup(t)
  const p = read({ ...extra, ...practice })
  const w = wallets()
  await db`INSERT INTO q_workers VALUES(${p.pool},now(),true)`
  const captain = await service(db, p, 'P01', null)
  assert(captain.offer)
  assert.equal(captain.substitute, true)
  const published = await service(db, p, 'P01', null, { action: 'publish', offer: captain.offer })
  assert(published.game)
  const id = published.game.id
  const view = async (actor: string) => {
    const { game } = await service(db, p, actor, id)
    assert(game)
    return game
  }
  const act = async (actor: string, action: Exclude<Extract<Command, { id: string }>['action'], 'grant'>, limit?: string) =>
    service(db, p, actor, id, { action, limit, version: (await view(actor)).version, id })
  const drain = async () => {
    for (let i = 0; i < 200; i++) if (!await tick(db, p, w.port, id)) return
    assert.fail('Unexpected payment loop')
  }
  let approvals = 0
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    const [g] = await load(db, p, id)
    const attempt = g.attempts.find(a => a.approval?.status === 'pending')
    const leg = g.engine.legs.find(l => l.id === attempt?.leg)
    assert(attempt && leg && leg.player === 'P10')
    assert.equal(url.href, `${p.nodes.P10.url}/decision/${attempt.hash}`)
    await w.port.send(transfer(leg, attempt), `test-only/${attempt.hash}`)
    approvals++
    return Response.json({ status: 'approved' })
  })
  await service(db, p, 'V', id, {
    action: 'grant', id, version: published.game.version, calendarReference: 'Practice 11', attested: true,
  })
  assert.equal((await view('P11')).canJoin, false)
  await assert.rejects(() => act('P11', 'join', '7.20'))
  await assert.rejects(() => act('P11', 'waitForSeat'))
  for (const actor of players) await act(actor, 'join', '7.20')
  await drain()
  await act('P01', 'close')
  await drain()
  await act('V', 'confirm')
  assert.equal(approvals, 1)
  assert.equal((await view('P11')).count, 10)
  assert.equal((await view('P11')).canJoin, false)
  await act('P11', 'waitForSeat')
  await act('P02', 'requestReplacement')
  const offer = (await view('P11')).replacement
  assert(offer?.canAccept)
  assert.equal(offer.price, '7.20')
  await act('P11', 'acceptReplacement', '7.20')
  await drain()
  assert.equal((await view('P02')).admission?.role, 'player')
  assert.equal((await view('P11')).admission, undefined)
  await act('V', 'confirm')
  await reconnect()
  const occupant = await view('P11')
  assert.equal(occupant.count, 10)
  assert.equal(occupant.price, '7.20')
  assert.equal(occupant.paid, '7.20')
  assert.equal(occupant.admission?.role, 'player')
  assert.equal((await view('P02')).admission, undefined)
  await act('P02', 'claim')
  await drain()
  assert.equal((await view('P02')).received, '7.20')
  await act('V', 'cancel')
  assert.equal((await view('P02')).owed, '0.00')
  assert.equal((await view('P11')).owed, '7.20')
  await act('P11', 'claim')
  await drain()
  assert.equal((await view('P11')).received, '7.20')
  assert.equal(approvals, 1)
})
