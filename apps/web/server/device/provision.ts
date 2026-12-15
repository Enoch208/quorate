// Operator-only. Never expose this process or the venue credential to a web route.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { createFiber, testnetChain } from '../fiber/index.ts'
import { check, endpoint, hash, hex, type NodeConfig, quantity, record } from '../fiber/rpc.ts'
import { readProfile } from '../payments/config.ts'
import { connect, load } from '../payments/store.ts'
import { ownerOnly } from '../signer/config.ts'

type Settings = { origin: string; phoneOrigin: string; gatewayPort: number; token: string; venue: NodeConfig }

export function deviceBinding(file: string) {
  ownerOnly(file)
  const config: Settings = JSON.parse(readFileSync(file, 'utf8'))
  const path = `${file}.sqlite`
  ownerOnly(path)
  const db = new DatabaseSync(path)
  const row = db.prepare('SELECT pubkey,funding FROM binding WHERE id=1').get()
  check(typeof row?.pubkey === 'string' && typeof row.funding === 'string', 'DEVICE_NOT_PAIRED')
  const P10 = { url: `http://127.0.0.1:${config.gatewayPort}`, token: config.token, key: row.pubkey }
  const V = config.venue
  const player = endpoint(P10)
  const venue = endpoint(V)
  check(player.key !== venue.key && player.address !== venue.address)
  return { db, config, player, venue, funding: JSON.parse(row.funding), nodes: { V, P10 } }
}

async function channels(peer: ReturnType<typeof endpoint>, key: string, pending: boolean) {
  const params = pending ? { only_pending: true } : { include_closed: false }
  const { channels } = record(await peer.rpc('list_channels', params))
  check(Array.isArray(channels))
  return channels.map(record).filter(c => c.pubkey === key)
}

const ckb = 100_000_000n

// Only a confirmed unspent testnet cell at the paired browser's funding lock
// unlocks the channel action. This read does not send or sign a transaction.
async function chain(method: string, params: unknown[] = []) {
  const response = await fetch('https://testnet.ckbapp.dev/', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12000),
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  check(response.ok)
  const reply = record(await response.json())
  check(reply.id === 1 && reply.jsonrpc === '2.0' && !reply.error)
  return reply.result
}

export async function confirmFunding(file: string) {
  check(process.env.QUORATE_ENABLE_TESTNET === '1')
  const { db, funding, player } = deviceBinding(file)
  try {
    await player.verify()
    check(await chain('get_block_hash', ['0x0']) === testnetChain)
    const tip = quantity(record(await chain('get_tip_header')).number)
    const search = { script: funding, script_type: 'lock', script_search_mode: 'exact' }
    const { objects } = record(await chain('get_cells', [search, 'desc', '0x20']))
    check(Array.isArray(objects))
    const funded = objects.some(data => {
      const cell = record(data)
      const output = record(cell.output)
      const lock = record(output.lock)
      return output.type === null && cell.output_data === '0x' && lock.code_hash === funding.code_hash &&
        lock.hash_type === funding.hash_type && lock.args === funding.args && quantity(output.capacity) >= 400n * ckb &&
        tip >= quantity(cell.block_number) + 2n
    })
    if (funded) db.prepare('UPDATE onboarding SET funded=1 WHERE id=1').run()
    return funded
  } finally {
    db.close()
  }
}

export async function accept(file: string) {
  check(process.env.QUORATE_ENABLE_TESTNET === '1')
  const { venue, player, db } = deviceBinding(file)
  try {
    await Promise.all([venue.verify(), player.verify()])
    check(db.prepare('SELECT funded FROM onboarding WHERE id=1').get()?.funded === 1)
    const [offers, initiators, live] = await Promise.all([
      channels(venue, player.key, true), channels(player, venue.key, false), channels(venue, player.key, false),
    ])
    if (!offers.length) return false
    check(offers.length === 1 && initiators.length === 1 && !live.length)
    const [v] = offers
    const [p] = initiators
    const id = hash(v.channel_id)
    check(id === p.channel_id && v.is_acceptor === true && p.is_acceptor === false)
    check([v, p].every(c => c.is_public === false && c.is_one_way === false && c.funding_udt_type_script === null &&
      record(c.state).state_name === 'NegotiatingFunding'))
    check(quantity(v.remote_balance) === 200n * ckb && quantity(v.local_balance) === 0n &&
      quantity(p.local_balance) === 200n * ckb && quantity(p.remote_balance) === 0n)
    // Do not repeat a venue contribution if the first RPC response was lost.
    writeFileSync(`${file}.accept`, id, { mode: 0o600, flag: 'wx' })
    const result = record(await venue.rpc('accept_channel', {
      temporary_channel_id: id, funding_amount: hex(150n * ckb),
    }))
    writeFileSync(`${file}.channel`, hash(result.channel_id), { mode: 0o600, flag: 'wx' })
    return true
  } finally {
    db.close()
  }
}

export async function ready(file: string) {
  const { db, nodes } = deviceBinding(file)
  db.close()
  const port = createFiber(nodes, testnetChain)
  await port.ready('P10', 'V', 9n * ckb)
  await port.ready('V', 'P10', 9n * ckb)
  const snapshot = await port.snapshot('P10', 'V')
  check(existsSync(`${file}.channel`) && snapshot.channelId === readFileSync(`${file}.channel`, 'utf8'))
  return true
}

export async function publishInvitation(file: string, profile: string, id: string) {
  const p = readProfile(profile)
  const { db, config, nodes } = deviceBinding(file)
  const sql = connect(p.database)
  try {
    check(/^[0-9a-f]{48}$/.test(id) && p.device && p.practiceDigest && p.nodes.V.key === nodes.V.key &&
      p.nodes.P10.key === nodes.P10.key && p.walletOrigin === config.origin && p.phoneOrigin === config.phoneOrigin)
    const [game] = await load(sql, p, id)
    check(game?.inventory?.practice && game.engine.state === 'open' && Date.parse(game.slot.deadline) > Date.now())
    db.prepare('UPDATE onboarding SET invitation=? WHERE id=1').run(id)
  } finally {
    await sql.end()
    db.close()
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [, , command, file, profile, id] = process.argv
  const run = async () => {
    check(process.env.QUORATE_ENABLE_TESTNET === '1')
    if (command === 'funded') return confirmFunding(file)
    if (command === 'check') return ready(file)
    if (command === 'accept' && profile === '--approve-150-test-ckb') return accept(file)
    if (command === 'invite') { await publishInvitation(file, profile, id); return true }
    throw new Error('Unknown operation.')
  }
  run().then(ok => {
    if (!ok) process.exitCode = 2
    process.stdout.write(ok ? 'Device check completed.\n' : 'Waiting for the browser channel.\n')
  }).catch(() => { process.stderr.write('Check the device binding, channel and local records.\n'); process.exitCode = 1 })
}
