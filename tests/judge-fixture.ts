import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createECDH } from 'node:crypto'
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestContext } from 'node:test'
import { testnetChain } from '../apps/web/server/fiber/rpc.ts'
import { digest, identities, players, readProfile } from '../apps/web/server/payments/config.ts'
import { tick } from '../apps/web/server/payments/store.ts'
import { startDesk } from '../apps/web/server/phone/desk.ts'
import { db } from './temporary-db.ts'
import { profile, wallets } from './wallet-fixture.ts'

export const origin = 'https://judge.example.org'
const hex = (amount: bigint) => `0x${amount.toString(16)}`

export async function listen(server: Server) {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  assert(address && typeof address !== 'string')
  return address.port
}

export const stop = (server: Server) => new Promise<void>((resolve, reject) =>
  server.close(error => error ? reject(error) : resolve()))

export async function fixture(t: TestContext, dailyGames = 3) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'judge-'))
  t.after(() => rmSync(dir, { force: true, recursive: true }))
  const path = (name: string) => join(dir, name)
  const save = (name: string, data: object) => {
    writeFileSync(path(name), JSON.stringify(data), { mode: 0o600 })
    return path(name)
  }
  const base = profile()
  const available = new Map(players.map(id => [id, 900_000_000n]))
  const checked = new Set<string>()
  const keys = Object.fromEntries(identities.map(id => [id, createECDH('secp256k1').generateKeys('hex', 'compressed')]))
  function channel(player: string, venue: boolean) {
    const funds = hex(available.get(player) ?? 0n)
    return {
      channel_id: `0x${digest(player)}`, channel_outpoint: `0x${digest(player)}00000000`,
      pubkey: keys[venue ? player : 'V'], is_public: false, is_one_way: false, enabled: true,
      state: { state_name: 'ChannelReady' }, funding_udt_type_script: null, pending_tlcs: [],
      local_balance: venue ? '0x0' : funds, remote_balance: venue ? funds : '0x0',
      offered_tlc_balance: '0x0', received_tlc_balance: '0x0',
    }
  }
  const rpc = createServer(async (req, res) => {
    const actor = req.url?.slice(1) ?? ''
    assert(identities.includes(actor))
    let text = ''
    for await (const part of req) text += part
    const { method, id, jsonrpc } = JSON.parse(text)
    assert(['node_info', 'list_channels'].includes(method))
    if (method === 'list_channels') checked.add(actor)
    const result = method === 'node_info'
      ? { version: '0.11.0-rc2', chain_hash: testnetChain, tlc_min_value: '0x0', pubkey: keys[actor] }
      : { channels: actor === 'V' ? players.map(id => channel(id, true)) : [channel(actor, false)] }
    res.end(JSON.stringify({ id, jsonrpc, result }))
  })
  const port = await listen(rpc)
  t.after(() => stop(rpc))
  const nodes = Object.fromEntries(identities.map(id => [id, { key: keys[id], url: `http://127.0.0.1:${port}/${id}` }]))
  const raw = {
    chain: testnetChain, key: base.key.toString('hex'), database: 'postgres:///postgres', nodes, codes: base.codes,
    slot: base.slot, practiceDigest: digest('judge code'), judge: { origin, dailyGames },
    inventory: { mode: 'operator', practice: true, resource: base.pool.slice(0, 18), timeZone: 'UTC',
      endsAt: new Date(Date.parse(base.slot.startsAt) + 3600000).toISOString() },
  }
  const file = save('profile.json', raw)
  const p = readProfile(file)
  await db`INSERT INTO q_workers VALUES(${p.pool},now(),true)`
  const w = wallets()
  async function drain(id: string) {
    for (let i = 0; i < 150; i++) if (!await tick(db, p, w.port, id)) return
    throw new Error('The judge payment queue did not drain.')
  }
  async function https(webPort: number) {
    const spare = createServer()
    const listenPort = await listen(spare)
    await stop(spare)
    const key = path('key.pem')
    const certificate = path('cert.pem')
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
      '-keyout', key, '-out', certificate, '-subj', '/CN=practice.internal'], { stdio: 'ignore' })
    const settings = save('https.json', { bind: '127.0.0.1', profile: file, key, certificate, webPort, listenPort, origin })
    delete process.env.QUORATE_STANDING_NODE
    delete process.env.QUORATE_ENABLE_TESTNET
    await assert.rejects(startDesk(settings))
    process.env.QUORATE_ENABLE_TESTNET = '1'
    const server = await startDesk(settings)
    t.after(server.stop)
    return listenPort
  }
  const certificate = () => readFileSync(path('cert.pem'))
  return { raw, save, p, w, drain, https, available, checked, certificate }
}
