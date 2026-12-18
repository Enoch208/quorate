import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { promisify } from 'node:util'
import { accept, confirmFunding, deviceBinding, deviceStatus, publishInvitation } from '../../apps/web/server/device/provision.ts'
import { digest, readProfile } from '../../apps/web/server/payments/config.ts'
import { finished } from '../../apps/web/server/payments/practice.ts'
import { service } from '../../apps/web/server/payments/service.ts'
import { connect, load, operating } from '../../apps/web/server/payments/store.ts'
import { startPhone } from '../../apps/web/server/phone/index.ts'
import { startDesk } from '../../apps/web/server/phone/desk.ts'
import { create, json, pinned, secret } from './files.mjs'

// The private sponsor verifies the genesis, lock and venue change and records
// its intent before broadcasting. Never start a second send after a lost reply.
async function sponsor(root, file) {
  const journal = `${root}/allocate-device-user.json`
  if (!existsSync(journal)) {
    const args = [`${root}/operations/device-sponsor.mjs`, 'user']
    const run = promisify(execFile)
    const opts = { encoding: 'utf8', timeout: 90_000 }
    const { stdout } = await run(process.execPath, args, opts)
    const preview = JSON.parse(stdout.split('\n')[0])
    assert.deepEqual(preview.players, ['device-user'])
    assert(preview.amountPerPlayer === '400 test CKB' && /^0x[a-f0-9]{64}$/.test(preview.hash))
    assert(BigInt(preview.feeShannons) > 0n && BigInt(preview.feeShannons) < 100000n)
    await run(process.execPath, [...args, preview.hash], opts)
    assert(json(journal).hash === preview.hash)
  }
  await confirmFunding(file)
}

export function profiles(dir, file, source, template, nodes) {
  const config = json(file)
  assert(template.inventory.practice === true && source.nodes.V.key === nodes.V.key)
  const shared = {
    chain: source.chain, database: source.database, device: true,
    nodes: { ...source.nodes, P10: nodes.P10, P11: source.nodes.P10 },
    phoneOrigin: config.phoneOrigin, walletOrigin: config.origin,
  }
  const grants = `${dir}/codes.json`
  if (!existsSync(grants)) {
    assert(!existsSync(`${dir}/profile.json`) && !existsSync(`${dir}/venue.json`))
    const newCodes = () => Object.fromEntries(Object.keys(shared.nodes).map(k => [k, secret(12)]))
    const practice = newCodes()
    create(grants, {
      practice, venue: { ...newCodes(), P10: practice.P10 }, practiceCode: secret(12),
      practiceKey: secret(32), venueKey: secret(32),
    })
  }
  const { practice, venue, practiceCode, practiceKey, venueKey } = json(grants)
  const hashes = codes => Object.fromEntries(Object.entries(codes).map(([role, code]) => [role, digest(code)]))
  const practicePath = pinned(`${dir}/profile.json`, {
    ...shared, key: practiceKey, codes: hashes(practice), practiceDigest: digest(practiceCode),
    slot: { ...template.slot, venue: 'Quorate practice pitch' },
    inventory: { ...template.inventory, resource: 'Device practice pitch' },
  })
  const venuePath = pinned(`${dir}/venue.json`, {
    ...shared, key: venueKey, codes: hashes(venue), operatorDesk: true,
  })
  const playerCodes = Object.fromEntries(Object.entries(venue).filter(([id]) => id.startsWith('P') && id !== 'P10'))
  return {
    practicePath, venuePath, practice: readProfile(practicePath), venue: readProfile(venuePath),
    access: { playerCodes, venueCode: venue.V, p10Code: practice.P10, p01Code: practice.P01, practiceCode },
  }
}

export function currentPractice(games) {
  const now = Date.now()
  return games.find(game => !finished(game, now)) ?? games[0]
}

async function firstInvitation(db, p, file, path) {
  assert(p.practiceDigest && p.inventory?.practice && !p.operatorDesk)
  let game = currentPractice(await load(db, p))
  if (!game) {
    const view = await service(db, p, 'P01', null)
    assert(view.canCreate && view.offer && view.slot.inventory.practice)
    const result = await service(db, p, 'P01', null, { action: 'publish', offer: view.offer })
    ;[game] = await load(db, p, result.game.id)
  }
  assert(game.inventory?.practice)
  if (game.engine.state === 'open' && Date.parse(game.slot.deadline) > Date.now()) {
    const { id, version } = game
    if (!game.inventory.calendarReference) {
      await service(db, p, 'V', id, {
        action: 'grant', id, version, attested: true, calendarReference: `Practice-${id.slice(0, 12)}`,
      })
    }
    await publishInvitation(file, path, id)
  }
  return game.id
}

export async function personal({ root, origin, tls, child, worker }) {
  const dir = `${root}/device/user`
  const file = `${dir}/device.json`
  const source = json(`${root}/nodes/profile.json`)
  const template = json(`${root}/template.json`)
  const phoneOrigin = origin(8743)
  const wallet = `${origin(8744)}/`
  if (!existsSync(file)) {
    assert(![`${file}.sqlite`, `${file}.accept`, `${dir}/codes.json`, `${root}/allocate-device-user.json`].some(existsSync))
    create(file, {
      bind: tls.bind, origin: origin(8744), phoneOrigin, cert: tls.certificate, key: tls.key,
      venue: source.nodes.V, peerPort: 18001, gatewayPort: 18591,
      token: secret(32), code: secret(), pairUntil: Date.now() + 43_200_000,
    })
  } else if (!existsSync(`${file}.sqlite`)) {
    assert(![`${file}.started`, `${file}.accept`, `${dir}/codes.json`, `${root}/allocate-device-user.json`].some(existsSync))
  }
  const cfg = json(file)
  assert(cfg.bind === tls.bind && cfg.origin === origin(8744) && cfg.phoneOrigin === phoneOrigin)
  assert.deepEqual(cfg.venue, source.nodes.V)
  child(['apps/web/server/device/index.ts', file])

  let active, db, id
  let stage = 'Starting the wallet.'
  let unavailable = false
  async function openDesks() {
    const binding = deviceBinding(file)
    try {
      active = profiles(dir, file, source, template, binding.nodes)
    } finally { binding.db.close() }
    const { practicePath, venuePath } = active
    db = connect(active.practice.database)
    for (const path of [practicePath, venuePath]) worker(path)
    try {
      await startPhone(pinned(`${dir}/https.json`, { ...tls, profiles: [practicePath, venuePath] }))
      for (const [profile, port] of [[practicePath, 8751], [venuePath, 8750]]) {
        await startDesk(pinned(`${profile}.https`, { ...tls, origin: origin(port), profile }))
      }
    } catch (error) {
      // A partial bind requires the supervisor to close all listeners before retrying.
      process.kill(process.pid, 'SIGTERM')
      throw error
    }
  }
  // Existing workers must resume even when the phone is asleep.
  if (existsSync(`${dir}/codes.json`)) await openDesks()
  return {
    async step() {
      if (!existsSync(`${file}.sqlite`)) return
      try {
        stage = (await deviceStatus(file)).stage
        if (!existsSync(`${file}.started`)) create(`${file}.started`, true)
        if (stage === 'awaiting-funding') await sponsor(root, file)
        if (stage === 'channel-requested' || stage === 'funded') await accept(file)
        unavailable = false
      } catch (error) {
        unavailable = true
        throw error
      }
      if (stage !== 'ready') return
      if (!active) await openDesks()
      if (!id && await operating(db, active.practice.pool))
        id = await firstInvitation(db, active.practice, file, active.practicePath)
    },
    async status() {
      const data = { device: unavailable ? 'Wallet verification pending. Keep the wallet open and refresh.' : stage }
      if (stage === 'awaiting-pairing') data.wallet = `${wallet}#pair=${json(file).code}`
      else if (stage !== 'expired') data.wallet = wallet
      if (!active) return data
      const latest = currentPractice(await load(db, active.practice))
      const invitation = latest && `${phoneOrigin}/dashboard/testnet/${latest.id}`
      return { ...data, ...active.access, invitation,
        venue: `${origin(8750)}/dashboard/testnet`, practice: `${origin(8751)}/dashboard/testnet` }
    },
  }
}
