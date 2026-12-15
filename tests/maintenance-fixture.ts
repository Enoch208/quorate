import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { unit } from '../packages/domain/booking.ts'
import { testnetChain } from '../apps/web/server/fiber/index.ts'
import { type Context, type Manifest, type Scenario, signedBytes, start, sweep } from '../apps/web/server/maintenance/index.ts'
import { digest, players } from '../apps/web/server/payments/config.ts'
import { approve } from '../apps/web/server/payments/interactive.ts'
import { latest, transfer } from '../apps/web/server/payments/journal.ts'
import { probe, probeKey } from '../apps/web/server/payments/probe.ts'
import { service } from '../apps/web/server/payments/service.ts'
import { load, revise, tick, type DB } from '../apps/web/server/payments/store.ts'
import { expire } from '../apps/web/server/payments/work.ts'
import { profile, wallets } from './wallet-fixture.ts'

export async function fleet(db: DB, independent = false) {
  const p = profile()
  const w = wallets()
  const keys = generateKeyPairSync('ed25519')
  const operator = keys.publicKey.export({ type: 'spki', format: 'pem' }).toString()
  for (const [actor, node] of Object.entries(p.nodes)) node.key = `02${digest(p.pool + actor)}`
  p.inventory = {
    mode: 'operator', resource: p.pool, practice: true, timeZone: 'UTC',
    endsAt: new Date(Date.now() + 10800000).toISOString(),
  }
  p.slot.inventory = p.inventory
  if (independent) p.walletOrigin = 'https://approval.invalid'
  let shortfall = 0n
  const port = {
    ...w.port,
    async snapshot(from: string, to: string) {
      const actor = from === 'V' ? to : from
      const channelId = `0x${digest(p.pool + actor)}`
      const net = [...w.paid.values()].reduce((sum,t) =>
        t.from === actor ? sum + t.amount : t.to === actor ? sum - t.amount : sum, 0n)
      const balance = (local: bigint, remote: bigint) => ({ local, remote, offered: 0n, received: 0n })
      const left = 200n * unit - net - shortfall
      const right = 30n * unit + net + shortfall
      return { channelId, outpoint: `${channelId}00000000`, sender: balance(left,right), receiver: balance(right,left) }
    },
  }
  await db`INSERT INTO q_workers VALUES(${p.pool},now(),true)`
  await probe(db, { ...p, inventory: undefined }, port)
  const [probeRecord] = await db`SELECT data FROM q_probes WHERE pool=${probeKey(p)}`
  const channels = []
  for (const actor of players.filter(actor => !independent || actor !== 'P10')) {
    const c = await port.snapshot(actor, 'V')
    channels.push({ actor, key: p.nodes[actor].key, channel: c.channelId, outpoint: c.outpoint,
      outbound: String(c.sender.local), reverse: String(c.receiver.local) })
  }
  const manifest: Manifest = {
    version: 1, revision: 1, purpose: 'isolated-team-test', pool: p.pool, asset: 'native-ckb', currency: 'Fibt',
    scenarios: independent ? ['A'] : ['A','A0','B','C'], independent: independent ? 'P10' : null,
    chain: testnetChain, resource: p.inventory.resource, venue: p.nodes.V.key, channels, canary: digest(probeRecord.data),
    validFrom: Date.now() - 1000, validUntil: Date.now() + 864000000, dailyCount: 100, dailyPrincipal: '720000000000', enabled: true,
  }
  const certify = (m: Manifest) => ({
    manifest: m, signature: sign(null, Buffer.from(signedBytes(m)), keys.privateKey).toString('base64'),
  })
  const ctx: Context = { p, port, db, operator, grant: certify(manifest) }
  const submit = async (id: string, actor: string, action: 'grant'|'join'|'close'|'confirm'|'claim', limit?: string) => {
    const [g] = await load(db,p,id)
    await db`UPDATE q_workers SET heartbeat=clock_timestamp() WHERE pool=${p.pool}`
    return service(db, p, actor, id, action === 'grant' ?
      { action, version: g.version, id, attested: true, calendarReference: id } :
      { action, version: g.version, id, limit })
  }
  async function drain(id: string) {
    for (let i = 0; i < 200; i++) {
      if (independent) {
        const [g] = await load(db,p,id)
        const l = g.engine.legs.find(x => x.player === 'P10')
        const a = l && latest(g,l)
        if (l && a?.approval?.status === 'pending' && a.address) {
          await port.send(transfer(l,a), `test-only/${a.hash}`)
          await revise(db,p.pool,id,'P10','test-approval',current => {
            const pending = current.engine.legs.find(x => x.id === l.id)
            const attempt = pending && latest(current,pending)
            assert(pending && attempt)
            approve(current,pending,attempt,'approved',Date.now())
          })
        }
      }
      if (!await tick(db,p,port,id)) return
    }
    assert.fail('Payment queue stalled')
  }
  async function book(kind: Scenario, count: number, claims = 8) {
    const request = `isolated-run-${count}`
    const run = await start(ctx, request, kind)
    const id = run.game
    await submit(id, 'V', 'grant')
    const growth = kind === 'B' || kind === 'C'
    for (const [i, who] of players.slice(0, growth ? 8 : kind === 'A0' ? 9 : 10).entries())
      await submit(id,who,'join',growth || i < 7 ? '9.00' : '7.20')
    await drain(id)
    await submit(id,'P01','close')
    await drain(id)
    if (kind !== 'A0') await submit(id,'V','confirm')
    if (growth) {
      await submit(id,'P09','join','7.20')
      await submit(id,'P10','join','7.20')
      await drain(id)
      await submit(id,'V','confirm')
      for (const actor of players.slice(0,claims)) await submit(id,actor,'claim')
      await drain(id)
    }
    return { id, request, run: run.run }
  }
  async function retire() {
    for (let i = 0; i < 12; i++) {
      const result = await sweep(ctx,true)
      if (result.status === 'retired') return
      assert.equal(result.status,'verified')
    }
    assert.fail('Reset queue stalled')
  }
  const finish = (id: string) => revise(db,p.pool,id,'worker','reserve',g => expire(g,Date.now()))
  return { p, ctx, w, manifest, certify, submit, drain, book, retire, finish, exhaust: (value: bigint) => { shortfall = value } }
}
