// Private, testnet-only provisioning. Neither the browser nor the public
// invitation service gets the venue signer, staff credentials or grant log.
import assert from 'node:assert/strict'
import { existsSync, readdirSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { accept, confirmFunding, deviceStatus } from '../../apps/web/server/device/provision.ts'
import { acceptedChannel, deviceJournal, registered } from '../../apps/web/server/device/records.ts'
import { digest, identities, players, readProfile } from '../../apps/web/server/payments/config.ts'
import { testnetChain } from '../../apps/web/server/fiber/rpc.ts'
import { publicTeamOrigin } from '../../apps/web/lib/team-origin.ts'
import { create, json, pinned, secret } from './files.mjs'

const directory = '/wallets'
const state = '/state'
const profile = '/published/independent.json'
const device = actor => `${directory}/${actor}.json`
const settings = `${state}/settings.json`
const publicWallet = ['https://wallet.usequorate.xyz', 'https://usequorate.xyz:8443']

export function provision(source, origin, walletDir, stateDir, now = Date.now()) {
  assert(publicWallet.includes(origin) && source.chain === testnetChain)
  assert.deepEqual(readdirSync(walletDir), [])
  assert.deepEqual(readdirSync(stateDir), [])
  const until = now + 7 * 86400000
  const config = {
    origin, bind: '127.0.0.1', listenPort: 8765, phoneOrigin: publicTeamOrigin,
    venue: source.nodes.V, peerPort: 18001, cert: '/internal.pem', key: '/internal-key.pem', pairUntil: until,
  }
  // Only these private credentials unlock the desk. The game issues separate
  // codes for every player, including the person playing in the captain's seat.
  const grants = Object.fromEntries(identities.map(actor => [actor, secret(12)]))
  const wallets = players.map((actor, i) => ({
    ...config, actor, gatewayPort: 18601 + i, token: secret(32), code: secret(),
  }))
  create(`${stateDir}/settings.json`, { key: secret(32), grants, wallets })
  for (const wallet of wallets) create(`${walletDir}/${wallet.actor}.json`, wallet)
}

export function buildProfile(source, settings, seats, phoneOrigin) {
  assert(source.chain === testnetChain && seats.length === 10 && settings.wallets.length === 10)
  const nodes = { V: source.nodes.V }
  const keys = new Set(Object.values(source.nodes).map(node => node.key))
  const locks = new Set()
  const channels = new Set()
  const walletOrigin = settings.wallets[0].origin
  assert(publicWallet.includes(walletOrigin))
  for (const [i, { config, node, funding, channel }] of seats.entries()) {
    const actor = players[i]
    assert.deepEqual(config, settings.wallets[i])
    assert.deepEqual(config.venue, nodes.V)
    assert(config.actor === actor && config.origin === walletOrigin && config.phoneOrigin === publicTeamOrigin)
    assert(node.token === config.token && node.url === `http://127.0.0.1:${config.gatewayPort}`)
    assert(!keys.has(node.key) && !locks.has(funding.args) && !channels.has(channel))
    assert(/^0x[a-f0-9]{40}$/.test(funding.args) && /^0x[a-f0-9]{64}$/.test(channel))
    keys.add(node.key)
    locks.add(funding.args)
    channels.add(channel)
    nodes[actor] = node
  }
  return {
    chain: source.chain, database: source.database, independent: true, device: true, operatorDesk: true,
    walletOrigin, phoneOrigin, key: settings.key, verificationPeer: source.nodes.P01, nodes,
    codes: Object.fromEntries(identities.map(actor => [actor, digest(settings.grants[actor])])),
  }
}

function channelIdentity(file) {
  const journal = deviceJournal(file)
  try {
    const { nodes, funding } = registered(journal)
    return { config: journal.config, node: nodes.P10, funding, channel: acceptedChannel(file) }
  } finally { journal.db.close() }
}

async function supervise() {
  const original = json('/pilot/nodes/profile.json')
  const privateOrigin = json('/legacy.json').phoneOrigin
  const expected = json(settings)
  const { sponsor, grantMatches } = await import('./independent-sponsor.mjs')
  const publish = () => {
    const result = buildProfile(original, expected, players.map(actor => channelIdentity(device(actor))), privateOrigin)
    pinned(profile, result)
    assert(readProfile(profile).independent)
  }
  // Reopen the original profile after a restart, even if a wallet is asleep.
  if (existsSync(profile)) publish()
  while (!existsSync(profile)) {
    const waiting = []
    for (const [index, actor] of players.entries()) {
      const path = device(actor)
      assert.deepEqual(json(path), expected.wallets[index])
      const verified = `${state}/${actor}.verified`
      if (existsSync(verified)) {
        assert.deepEqual(json(verified), channelIdentity(path))
        continue
      }
      try {
        const { stage } = await deviceStatus(path)
        if (stage === 'awaiting-funding') {
          if (grantMatches(actor, path)) await confirmFunding(path)
          else waiting.push(actor)
        }
        if (stage === 'channel-requested' || stage === 'funded') {
          assert(grantMatches(actor, path))
          await accept(path)
        }
        if (stage === 'ready') pinned(verified, channelIdentity(path))
      } catch {
        console.error(`${actor} is waiting for a verified channel or sponsor response.`)
      }
    }
    if (waiting.length) {
      try { await sponsor(waiting) } catch { console.error('Check the original sponsor journal and testnet response.') }
    }
    if (players.every(actor => existsSync(`${state}/${actor}.verified`))) publish()
    await wait(4000)
  }
  // Recheck pins at startup, then leave recovery to the single payment worker.
  console.log('All ten independent channels have been verified.')
}

async function report() {
  const seats = await Promise.all(players.map(async actor => {
    try { return [actor, (await deviceStatus(device(actor))).stage] }
    catch { return [actor, 'verification-needed'] }
  }))
  let worker = false
  if (existsSync(profile)) {
    const { connect, operating } = await import('../../apps/web/server/payments/store.ts')
    const p = readProfile(profile)
    const db = connect(p.database)
    try { worker = Boolean(p.independent && await operating(db, p.pool)) }
    finally { await db.end() }
  }
  const ready = seats.filter(([, s]) => s === 'ready').length
  console.log(JSON.stringify({ seats: Object.fromEntries(seats), ready, worker, readyForDesk: ready === 10 && worker }, null, 2))
}

async function main() {
  process.umask(0o077)
  assert(process.env.QUORATE_ENABLE_TESTNET === '1')
  const mode = process.argv[2]
  if (mode === 'init') return provision(json('/pilot/nodes/profile.json'), process.argv[3], directory, state)
  if (mode === 'check') return report()
  if (mode === 'supervise') return supervise()
  throw new Error('Unknown independent pilot mode.')
}
if (import.meta.main) main().catch(() => {
  console.error('Check the ten original wallet journals and private settings before continuing.')
  process.exitCode = 1
})
