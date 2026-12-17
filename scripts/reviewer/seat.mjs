import { createPrivateKey, X509Certificate } from 'node:crypto'
import { existsSync, mkdirSync, renameSync } from 'node:fs'
import { isIPv4 } from 'node:net'
import { basename } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { deviceJournal, registered, acceptedChannel } from '../../apps/web/server/device/records.ts'
import { renewPairing } from '../../apps/web/server/device/renew.ts'
import { createFiber, testnetChain } from '../../apps/web/server/fiber/index.ts'
import { endpoint, quantity } from '../../apps/web/server/fiber/rpc.ts'
import { digest, identities, readProfile } from '../../apps/web/server/payments/config.ts'
import { certified } from '../../apps/web/server/payments/probe.ts'
import { connect } from '../../apps/web/server/payments/store.ts'
import { ownerOnly } from '../../apps/web/server/signer/config.ts'
import { create, json, pinned, read, secret } from '../pilot/files.mjs'

export function requireSeat(valid, reason = 'INCONSISTENT_INSTALLATION') {
  if (!valid) throw new Error(reason)
}

export function installation(root) {
  ownerOnly(root, true)
  const id = /^review-([0-9]{2})$/.exec(basename(root))?.[1]
  requireSeat(id && id !== '00', 'USE_NUMBERED_REVIEW_DIRECTORY')
  const base = 24000 + Number(id) * 32
  const { bind, hostname } = json(`${root}/network.json`)
  requireSeat(typeof bind === 'string' && isIPv4(bind) && /^100\.(?:6[4-9]|[789][0-9]|1[01][0-9]|12[0-7])\./.test(bind) &&
    typeof hostname === 'string' && !hostname.startsWith('quorate-pilot') &&
    /^[a-z0-9][a-z0-9-]{0,62}\.[a-z0-9][a-z0-9-]*\.ts\.net$/.test(hostname), 'DEDICATED_TAILNET_REQUIRED')
  const cert = `${root}/tls.crt`
  const key = `${root}/tls.key`
  const certificate = new X509Certificate(read(cert))
  requireSeat(certificate.checkHost(hostname, { wildcards: false }) === hostname &&
    certificate.checkPrivateKey(createPrivateKey(read(key))) && Date.parse(certificate.validFrom) <= Date.now() &&
    Date.now() < Date.parse(certificate.validTo), 'INVALID_REVIEW_CERTIFICATE')
  const origin = n => `https://${hostname}:${base + n}`
  const network = {
    origin: origin(22), phoneOrigin: origin(23), bind, cert, key, gatewayPort: base + 25, peerPort: base + 1,
  }
  ownerOnly(`${root}/nodes`, true)
  const manifest = json(`${root}/nodes/testnet.json`)
  const file = `${root}/nodes/profile.json`
  const data = json(file)
  requireSeat(manifest.profile === 'full' && manifest.base === base &&
    [manifest.salt, manifest.tag].every(v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)) &&
    Object.keys(data).sort().join() === 'chain,codes,database,key,nodes,slot' &&
    data.database === `postgres:///quorate_review_${id}` && data.chain === testnetChain, 'DEDICATED_POOL_REQUIRED')
  const source = readProfile(file)
  for (const [i, actor] of identities.entries()) {
    const node = source.nodes[actor]
    requireSeat(node.url === `http://127.0.0.1:${base + i * 2}` &&
      Object.keys(node).sort().join() === 'key,url', 'DEDICATED_NODES_REQUIRED')
    endpoint(node)
  }
  network.venue = source.nodes.V
  const dir = `${root}/seat`
  const scope = digest(JSON.stringify([root, network, data, manifest]))
  return { dir, source, network, scope, desk: origin(24), device: `${dir}/device.json`, profile: `${dir}/profile.json` }
}

const poolPin = s => digest(s.scope + json(`${s.dir}/pin.json`).grants)

export async function verifyPool(s) {
  const db = connect(s.source.database)
  try {
    const [row] = await db`SELECT current_database() AS name, pin FROM q_reviewer WHERE id=1`
    requireSeat(row && `postgres:///${row.name}` === s.source.database && row.pin === poolPin(s), 'WRONG_REVIEW_POOL')
  } finally { await db.end() }
}

export async function prepare(s) {
  const { source } = s
  const db = connect(source.database)
  try {
    const [row] = await db`SELECT current_database() AS name,
      EXISTS (SELECT FROM q_games) OR EXISTS (SELECT FROM q_workers) AS occupied`
    requireSeat(`postgres:///${row.name}` === source.database && !row.occupied, 'REVIEW_DATABASE_IN_USE')
    const port = createFiber(source.nodes, testnetChain)
    requireSeat(await certified(db, source, port), 'PREPARED_PROBE_REQUIRED')
    const v = endpoint(source.nodes.V)
    const [info, live, pending] = await Promise.all([
      v.identity(), v.rpc('list_channels', { include_closed: false }), v.rpc('list_channels', { only_pending: true }),
    ])
    requireSeat(quantity(info.auto_accept_channel_ckb_funding_amount) === 0n && pending.channels.length === 0 &&
      live.channels.length === 9 && live.channels.every(c => c.pending_tlcs?.length === 0), 'CHECK_DEDICATED_CHANNELS')
    for (const actor of identities.slice(1, 10)) {
      await port.ready(actor, 'V', 900000000n)
      await port.ready('V', actor, 900000000n)
    }
    await db.begin(async tx => {
      await tx`CREATE TABLE IF NOT EXISTS q_reviewer(id integer PRIMARY KEY CHECK(id=1), pin text NOT NULL)`
      const rows = await tx`INSERT INTO q_reviewer VALUES(1,'') ON CONFLICT DO NOTHING RETURNING id`
      requireSeat(rows.length === 1, 'REVIEW_DATABASE_IN_USE')
      initialize(s)
      await tx`UPDATE q_reviewer SET pin=${poolPin(s)} WHERE id=1`
    })
  } finally { await db.end() }
}

const pairing = cfg => ({ link: `${cfg.origin}/#pair=${cfg.code}`, expires: new Date(cfg.pairUntil).toISOString() })

export function initialize(s) {
  mkdirSync(s.dir, { mode: 0o700 })
  const cfg = { ...s.network, code: secret(), token: secret(32), pairUntil: Date.now() + 43_200_000 }
  const grants = { key: secret(32), desk: secret(), players: Object.fromEntries(identities.map(id => [id, secret()])) }
  create(s.device, cfg)
  create(`${s.dir}/grants.json`, grants)
  create(`${s.dir}/pin.json`, { scope: s.scope, device: digest(JSON.stringify(cfg)), grants: digest(JSON.stringify(grants)) })
  create(`${s.dir}/pair.json`, pairing(cfg))
}

export async function renew(s) {
  const file = `${s.dir}/pin.json`
  const pin = json(file)
  const link = `${s.dir}/pair.json`
  requireSeat(!existsSync(`${s.dir}/grant-request.json`) && !existsSync(s.profile) &&
    isDeepStrictEqual(json(link), pairing(json(s.device))), 'CHECK_ORIGINAL_GRANT')
  await renewPairing(s.device)
  const cfg = json(s.device)
  renameSync(create(`${file}.new`, { ...pin, device: digest(JSON.stringify(cfg)) }), file)
  renameSync(create(`${link}.new`, pairing(cfg)), link)
}

export function openSeat(root) {
  const seat = installation(root)
  ownerOnly(seat.dir, true)
  const pin = json(`${seat.dir}/pin.json`)
  const cfg = json(seat.device)
  const grants = json(`${seat.dir}/grants.json`)
  requireSeat(seat.scope === pin.scope && digest(JSON.stringify(cfg)) === pin.device &&
    digest(JSON.stringify(grants)) === pin.grants, 'REVIEW_BINDING_CHANGED')
  return { ...seat, grants }
}

export function startWallet(s) {
  const marker = `${s.dir}/started.json`
  if (!existsSync(marker)) {
    requireSeat(![`${s.device}.sqlite`, `${s.device}.accept`, `${s.device}.channel`, s.profile,
      `${s.dir}/grant-request.json`].some(existsSync), 'MISSING_WALLET_MARKER')
    create(marker, s.scope)
    return
  }
  requireSeat(json(marker) === s.scope, 'WALLET_SCOPE_CHANGED')
  const journal = deviceJournal(s.device)
  try {
    requireSeat(journal.row.auth || ![`${s.device}.accept`, `${s.device}.channel`, s.profile,
      `${s.dir}/grant-request.json`].some(existsSync), 'WALLET_JOURNAL_LOST')
  } finally { journal.db.close() }
}

export function reviewer(s) {
  const journal = deviceJournal(s.device)
  try {
    const binding = registered(journal)
    requireSeat(!Object.values(s.source.nodes).some(n => n.key === binding.player.key), 'PREPARED_WALLET_FORBIDDEN')
    return binding
  } finally { journal.db.close() }
}

function files(s) {
  const { dir, grants, network, source } = s
  const { nodes } = reviewer(s)
  const time = hours => new Date(json(s.device).pairUntil + hours * 3600000).toISOString()
  const settings = {
    database: source.database, chain: testnetChain, device: true,
    walletOrigin: network.origin, phoneOrigin: network.phoneOrigin, nodes: { ...source.nodes, ...nodes },
    key: grants.key, practiceDigest: digest(grants.desk),
    codes: Object.fromEntries(identities.map(id => [id, digest(grants.players[id])])),
    slot: { venue: 'Quorate reviewer practice pitch', deadline: time(0), startsAt: time(1) },
    inventory: { mode: 'operator', practice: true, timeZone: 'UTC', resource: 'Reviewer pitch', endsAt: time(2) },
  }
  const tls = { bind: network.bind, webPort: 5298, certificate: network.cert, key: network.key }
  return {
    [s.profile]: settings,
    [`${dir}/phone.json`]: { ...tls, profiles: [s.profile] },
    [`${dir}/desk.json`]: { ...tls, origin: s.desk, profile: s.profile },
    [`${dir}/staff.json`]: { desk: s.desk, practiceCode: grants.desk },
    [`${dir}/player.json`]: { player: 'P10', code: grants.players.P10 },
    [`${dir}/active.json`]: { scope: s.scope, channel: acceptedChannel(s.device) },
  }
}

export function activate(s) {
  for (const [path, value] of Object.entries(files(s))) pinned(path, value)
  return active(s)
}

export function active(s) {
  for (const [path, value] of Object.entries(files(s))) requireSeat(isDeepStrictEqual(json(path), value), 'ACTIVE_REVIEW_CHANGED')
  const p = readProfile(s.profile)
  requireSeat(p.device && p.inventory?.practice && !p.operatorDesk && p.pool !== s.source.pool)
  return p
}
