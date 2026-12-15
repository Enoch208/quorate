import { createHash } from 'node:crypto'
import { closeSync, constants, existsSync, fstatSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { check, type Endpoint, endpoint, FiberError, hash, hex, type NodeConfig, quantity, record, testnetChain } from './rpc.ts'

const ckb = 100_000_000n
const reserve = 100n * ckb
const usage = 'channels.ts status P01 | channels.ts open P01 PLAYER_CKB VENUE_CKB VENUE_P2P_PORT [--submit]'
const fingerprint = (s: string) => createHash('sha256').update(s).digest('hex')

export function localPeer(key: string, port: number) {
  check(Number.isInteger(port) && port > 0 && port < 65536, 'FIBER_P2P_PORT')
  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
  const digest = createHash('sha256').update(Buffer.from(key, 'hex')).digest('hex')
  let n = BigInt(`0x1220${digest}`)
  let id = ''
  while (n) {
    id = alphabet[Number(n % 58n)] + id
    n /= 58n
  }
  return `/ip4/127.0.0.1/tcp/${port}/p2p/${id}`
}

function amount(value: string) {
  check(/^\d{1,4}(?:\.\d{1,8})?$/.test(value), 'FIBER_FUNDING')
  const [whole, decimal = ''] = value.split('.')
  const n = BigInt(whole) * ckb + BigInt(decimal.padEnd(8, '0'))
  check(n >= reserve, 'FIBER_RESERVE')
  return n
}

function localNodes(file: string, id: string) {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const stat = fstatSync(fd)
    check(stat.isFile() && !(stat.mode & 0o077) && stat.uid === process.getuid?.(), 'FIBER_PROFILE_PERMISSIONS')
    const { nodes, chain, otherPlayers = [] } = JSON.parse(readFileSync(fd, 'utf8')) as {
      nodes: Record<string, NodeConfig>; chain: string; otherPlayers?: string[]
    }
    check(chain === testnetChain, 'FIBER_NETWORK')
    const count = Object.keys(nodes).length
    check(count === 2 || count === 11, 'FIBER_PROFILE')
    const ids = ['V', ...Array.from({ length: count - 1 }, (_, i) => `P${String(i + 1).padStart(2, '0')}`)]
    check(ids.includes(id) && ids.every(name => Object.hasOwn(nodes, name)), 'FIBER_PROFILE')
    const all = ids.map(name => endpoint(nodes[name]))
    check(new Set(all.map(node => node.key)).size === ids.length, 'FIBER_NODE_BINDING')
    const addresses = all.map(node => new URL(node.address))
    check(new Set(addresses.map(url => url.port)).size === ids.length &&
      addresses.every(url => ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)), 'FIBER_LOCAL_ONLY')
    check(Array.isArray(otherPlayers) && otherPlayers.length <= 1 && otherPlayers.every(key =>
      typeof key === 'string' && /^0[23][0-9a-f]{64}$/.test(key) && all.every(node => node.key !== key)), 'FIBER_PROFILE')
    const players = new Set([...all.slice(1).map(node => node.key), ...otherPlayers])
    return { venue: all[0], player: all[ids.indexOf(id)], players }
  } finally {
    closeSync(fd)
  }
}

async function side(node: Endpoint, peer: Endpoint, allowed?: Set<string>) {
  const info = await node.identity()
  const [active, pending, peers] = await Promise.all([
    node.rpc('list_channels', { include_closed: false }), node.rpc('list_channels', { only_pending: true }),
    node.rpc('list_peers'),
  ])
  const rows = (response: unknown) => {
    const list = record(response).channels
    check(Array.isArray(list))
    const all = list.map(record)
    const pair = all.filter(c => c.pubkey === peer.key)
    check(pair.length <= 1 && all.every(c => allowed
      ? typeof c.pubkey === 'string' && allowed.has(c.pubkey) : c.pubkey === peer.key), 'FIBER_UNEXPECTED_CHANNEL')
    for (const c of all) {
      check(c.is_acceptor === Boolean(allowed) && c.is_public === false && c.is_one_way === false &&
        c.funding_udt_type_script === null, 'FIBER_CHANNEL_MISMATCH')
      hash(c.channel_id)
    }
    return pair.at(0)
  }
  const live = rows(active)
  const opening = rows(pending)
  check(!live || !opening || opening.channel_id === live.channel_id, 'FIBER_PENDING_CONFLICT')
  const channel = live ?? opening
  const list = record(peers).peers
  check(Array.isArray(list))
  const connected = list.map(record).filter(item => item.pubkey === peer.key)
  check(connected.length <= 1 && connected.every(p => typeof p.address === 'string' &&
    /^\/ip4\/127\.0\.0\.1\/tcp\/\d+(?:\/p2p\/[A-Za-z0-9]+)?$/.test(p.address)), 'FIBER_PEER_ADDRESS')
  return { info, channel, live, opening, connected: connected.length === 1 }
}

async function readPair(pair: ReturnType<typeof localNodes>) {
  const [p, v] = await Promise.all([side(pair.player, pair.venue), side(pair.venue, pair.player, pair.players)])
  const min = quantity(v.info.open_channel_auto_accept_min_ckb_funding_amount)
  const contribution = quantity(v.info.auto_accept_channel_ckb_funding_amount)
  const a = p.channel
  const b = v.channel
  const state = (c: typeof a) => c ? record(c.state).state_name : null
  const connected = p.connected && v.connected
  const ready = state(a) === 'ChannelReady' && state(b) === 'ChannelReady'
  if (ready && a && b) {
    check(a.channel_id === b.channel_id && typeof a.channel_outpoint === 'string' &&
      /^0x[a-f0-9]{72}$/.test(a.channel_outpoint) && a.channel_outpoint === b.channel_outpoint &&
      a.enabled === true && b.enabled === true && !p.opening && !v.opening, 'FIBER_CHANNEL_MISMATCH')
  }
  const phase = ready ? 'ready' : a || b ? 'pending' : 'empty'
  const report = {
    phase, connected, playerState: state(a), venueState: state(b),
    autoMinimumShannons: min.toString(), autoContributionShannons: contribution.toString(),
    playerBalanceShannons: a ? quantity(a.local_balance).toString() : null,
    venueBalanceShannons: b ? quantity(b.local_balance).toString() : null,
  }
  return { report, p, v, min, contribution }
}

function marker(path: string, value: string) {
  check(!existsSync(path), 'FIBER_ALREADY_SUBMITTED')
  writeFileSync(path, value, { mode: 0o600, flag: 'wx', flush: true })
}

export async function channelCommand(args: string[], file: string | undefined) {
  const [action, id, playerCKB, venueCKB, port, submit] = args
  check(file && /^P(?:0[1-9]|10)$/.test(id) && ((action === 'status' && args.length === 2) ||
    (action === 'open' && (args.length === 5 || (args.length === 6 && submit === '--submit')))), usage)
  const pair = localNodes(file, id)
  const { player, venue } = pair
  const base = `${file}.${id}.channel`
  const initial = await readPair(pair)
  if (initial.report.phase === 'ready' && existsSync(`${base}.final`)) {
    check(initial.p.channel?.channel_id === readFileSync(`${base}.final`, 'utf8'), 'FIBER_CHANNEL_MISMATCH')
  }
  const status = {
    id, ...initial.report, openingSubmitted: existsSync(base), acceptanceSubmitted: existsSync(`${base}.accept`),
  }
  if (action === 'status') return status
  const offered = amount(playerCKB)
  const accepted = amount(venueCKB)
  check(offered > reserve && offered + accepted <= 1000n * ckb, 'FIBER_FUNDING_CAP')
  check(/^\d{1,5}$/.test(port), 'FIBER_P2P_PORT')
  const address = localPeer(venue.key, Number(port))
  function automatic(s: typeof initial) {
    const auto = s.contribution > 0n && offered - reserve >= s.min
    check(!auto || accepted === s.contribution, 'FIBER_AUTO_ACCEPT_CONFLICT')
    return auto
  }
  const auto = automatic(initial)
  if (!submit || status.phase === 'ready') return { ...status, auto, playerCKB, venueCKB }
  const plan = fingerprint([player.key, venue.key, address, offered, accepted].join('/'))
  const tempFile = `${base}.temporary`
  if (!status.openingSubmitted) {
    check(status.phase === 'empty' && !status.acceptanceSubmitted && !existsSync(tempFile), 'FIBER_ALREADY_PENDING')
    if (!status.connected) {
      check(!initial.p.connected && !initial.v.connected, 'FIBER_PEER_SYNC')
      check(await player.rpc('connect_peer', { address, save: true }) === null, 'FIBER_CONNECT')
    }
    let before = await readPair(pair)
    for (let i = 0; !before.report.connected && i < 20; i++) {
      await wait(500)
      before = await readPair(pair)
    }
    check(before.report.connected && before.report.phase === 'empty' && automatic(before) === auto, 'FIBER_CHECK_PEER')
    marker(base, plan)
    const reply = record(await player.rpc('open_channel', {
      pubkey: venue.key, public: false, one_way: false, funding_amount: hex(offered),
    }))
    marker(tempFile, hash(reply.temporary_channel_id))
  }
  check(readFileSync(base, 'utf8') === plan && existsSync(tempFile), 'FIBER_RECONCILE_OPEN')
  const temporary = hash(readFileSync(tempFile, 'utf8'))
  for (let i = 0; i < 20; i++) {
    const current = await readPair(pair)
    const { p, v, report } = current
    if (report.phase === 'ready' || auto || existsSync(`${base}.accept`)) return { id, ...report, openingSubmitted: true, auto }
    if (v.opening && p.opening) {
      check(report.connected && !automatic(current) && !v.live &&
        report.playerState === 'NegotiatingFunding' && report.venueState === 'NegotiatingFunding' &&
        v.opening.channel_id === temporary && p.opening.channel_id === temporary &&
        quantity(v.opening.remote_balance) === offered - reserve && quantity(v.opening.local_balance) === 0n,
      'FIBER_RECONCILE_OPEN')
      marker(`${base}.accept`, temporary)
      const reply = record(await venue.rpc('accept_channel', { temporary_channel_id: temporary, funding_amount: hex(accepted) }))
      marker(`${base}.final`, hash(reply.channel_id))
      return { id, phase: 'accepted', ready: false }
    }
    await wait(500)
  }
  throw new FiberError('FIBER_RECONCILE_OPEN')
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  channelCommand(process.argv.slice(2), process.env.QUORATE_FIBER_CONFIG).then(
    data => process.stdout.write(`${JSON.stringify(data)}\n`),
    err => {
      process.stderr.write(`${err instanceof FiberError ? err.code : 'FIBER_SETUP_FAILED'}. Check status before proceeding.\n`)
      process.exitCode = 1
    },
  )
}
