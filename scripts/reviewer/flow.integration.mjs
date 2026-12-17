import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { request } from 'node:https'
import { Server } from 'node:net'
import { test } from 'node:test'
import { readProfile } from '../../apps/web/server/payments/config.ts'
import { probeKey } from '../../apps/web/server/payments/probe.ts'
import { connect, load, migrate } from '../../apps/web/server/payments/store.ts'
import { startDesk } from '../../apps/web/server/phone/desk.ts'
import { startPhone } from '../../apps/web/server/phone/index.ts'
import { db } from '../../tests/temporary-db.ts'
import { json, secret } from '../pilot/files.mjs'
import { command } from './cli.mjs'
import { fixture } from './fixture.mjs'
import { offlineRPC } from './rpc-fixture.mjs'
import { active, openSeat, startWallet } from './seat.mjs'

async function wallet(t, s) {
  const { network, device } = s
  const servers = []
  const listen = Server.prototype.listen
  const ready = Promise.withResolvers()
  const origins = [network.origin, network.phoneOrigin, s.desk]
  const ports = new Map()
  t.mock.method(Server.prototype, 'listen', function (...args) {
    if (args[1] === network.bind || args[0] === network.gatewayPort) {
      const origin = origins.find(name => new URL(name).port === String(args[0]))
      if (origin === network.origin || !origin) servers.push(this)
      this.once('listening', () => {
        ports.set(origin, this.address().port)
        if (origin === network.origin) ready.resolve()
      })
      args[1] = '127.0.0.1'
      args[0] = 0
    }
    return listen.apply(this, args)
  })
  t.after(() => { for (const server of servers) server.close() })
  startWallet(s)
  const original = process.argv
  process.argv = [...original.slice(0, 2), device]
  try {
    await import('../../apps/web/server/device/index.ts')
    await ready.promise
  } finally { process.argv = original }
  const ca = readFileSync(network.cert)
  return (origin, path, input, cookie = '', actor = '') => new Promise((resolve, reject) => {
    const url = new URL(origin)
    const headers = {
      host: url.host, origin, cookie, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json',
      'x-quorate-actor': actor,
    }
    const req = request({
      agent: false, method: 'POST', hostname: '127.0.0.1', port: ports.get(origin), servername: url.hostname,
      ca, path, headers,
    }, res => {
      let data = ''
      res.on('data', chunk => { data += chunk })
      res.on('end', () => resolve({
        status: res.statusCode, data: data && JSON.parse(data), token: res.headers['set-cookie']?.[0].split(';')[0],
      }))
    })
    req.on('error', reject)
    req.end(JSON.stringify(input))
  })
}

test('offline RPC, real TLS pairing, grants, channel checks, invitation and staff separation', { timeout: 20000 }, async t => {
  const env = process.env
  process.env = { PGHOST: env.PGHOST, PGPORT: env.PGPORT, PGUSER: env.PGUSER, QUORATE_ENABLE_TESTNET: '1' }
  t.after(() => { process.env = env })
  const f = fixture(t, '81')
  const { state, probe } = offlineRPC(t, f)
  await db.unsafe('CREATE DATABASE quorate_review_81')
  const sql = connect(f.source.database)
  t.after(() => sql.end())
  await migrate(sql)
  const run = (name, ...args) => command([name, f.root, ...args])
  await assert.rejects(run('init', '--isolated-testnet'), /PREPARED_PROBE_REQUIRED/)
  const key = probeKey(readProfile(f.file))
  const proof = JSON.stringify({ snapshots: [probe] })
  await sql`INSERT INTO q_probes(pool,data,passed) VALUES(${key},${proof},true)`
  await run('init', '--isolated-testnet')
  await assert.rejects(run('init', '--isolated-testnet'), /REVIEW_DATABASE_IN_USE/)
  const s = openSeat(f.root)
  const { origin, phoneOrigin } = s.network
  const post = await wallet(t, s)
  const code = new URL(json(`${s.dir}/pair.json`).link).hash.slice(6)
  const pair = auth => post(origin, '/session', { auth, code })
  assert.equal((await run('status')).stage, 'awaiting-pairing')
  assert.equal((await post(origin, '/available', { code })).data.available, true)
  const session = await pair(secret(32))
  assert.equal(session.status, 200)
  assert.equal((await pair(secret(32))).status, 403)
  assert.equal((await post(origin, '/identity', state.device)).status, 403)
  assert.equal((await post(origin, '/identity', state.device, session.token)).status, 200)
  assert.equal((await run('status')).stage, 'awaiting-funding')
  assert.equal((await run('reserve', '--approve-400-test-ckb')).broadcast, false)
  await assert.rejects(run('reserve', '--approve-400-test-ckb'), /GRANT_ALREADY_RESERVED/)
  await assert.rejects(run('funded'), /WAIT_FOR_CONFIRMED_CELL/)
  state.funded = true
  await run('funded')
  const setup = () => post(origin, '/setup', {}, session.token)
  assert.deepEqual((await setup()).data, { funded: true, invite: null })
  await assert.rejects(run('accept', '--approve-150-test-ckb'), /NO_PENDING_CHANNEL/)
  state.opening = true
  await run('accept', '--approve-150-test-ckb')
  await assert.rejects(run('accept', '--approve-150-test-ckb'), /NO_PENDING_CHANNEL/)
  assert.equal(state.accepted, 1)
  assert.equal((await run('status')).stage, 'ready')
  await run('activate')
  const p = active(s)
  const phone = await startPhone(`${s.dir}/phone.json`)
  t.after(phone.stop)
  const staff = await startDesk(`${s.dir}/desk.json`)
  t.after(staff.stop)
  await assert.rejects(run('invite', '--open-practice'), /WAIT_FOR_READY_WORKER/)
  await sql`INSERT INTO q_workers VALUES(${p.pool},now(),true)`
  const first = await run('invite', '--open-practice')
  assert.deepEqual(await run('invite', '--open-practice'), first)
  const games = await load(sql, p)
  assert.equal(games.length, 1)
  const [game] = games
  assert.equal(game.engine.legs.length, 0)
  assert.equal((await setup()).data.invite, `${phoneOrigin}/dashboard/testnet/${game.id}`)
  const api = `/api/testnet?id=${game.id}`
  const player = json(`${s.dir}/player.json`).code
  const team = json(`${s.dir}/staff.json`).practiceCode
  const login = (service, code) => post(service, api, { action: 'login', code })
  assert.equal((await login(s.desk, player)).status, 409)
  assert.equal((await login(phoneOrigin, team)).status, 409)
  assert.equal((await login(s.desk, team)).data.practiceDesk, true)
  const phoneView = await login(phoneOrigin, player)
  assert.equal(phoneView.data.actor, 'P10')
  assert.equal(phoneView.data.game.id, game.id)
  assert.equal(phoneView.data.phoneWalletOrigin, origin)
  assert.equal((await post(phoneOrigin, api, { action: 'switch', role: 'V' }, phoneView.token, 'P10')).status, 409)
  assert.equal((await post(phoneOrigin, api, {
    action: 'join', id: game.id, version: game.version, limit: '7.20',
  }, phoneView.token, 'P10')).status, 200)
})
