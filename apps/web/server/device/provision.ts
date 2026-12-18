// Operator-only. Never expose this process or the venue credential to a web route.
import { existsSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { createFiber, testnetChain } from '../fiber/index.ts'
import { check, type Endpoint, FiberError, hash, hex, quantity, record } from '../fiber/rpc.ts'
import { readProfile } from '../payments/config.ts'
import { connect, load } from '../payments/store.ts'
import { acceptedChannel, deviceJournal, pairingOpen, registered } from './records.ts'
import { renewPairing } from './renew.ts'

export function deviceBinding(file: string) {
  const journal = deviceJournal(file, false)
  try {
    return { db: journal.db, config: journal.config, ...registered(journal) }
  } catch (error) {
    journal.db.close()
    throw error
  }
}

async function channels(peer: Endpoint, key: string, pending: boolean) {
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

async function grantUnspent(funding: ReturnType<typeof registered>['funding']) {
  check(await chain('get_block_hash', ['0x0']) === testnetChain)
  const tip = quantity(record(await chain('get_tip_header')).number)
  const search = { script: funding, script_type: 'lock', script_search_mode: 'exact' }
  const { objects } = record(await chain('get_cells', [search, 'desc', '0x20']))
  check(Array.isArray(objects))
  return objects.some(data => {
    const cell = record(data)
    const output = record(cell.output)
    const lock = record(output.lock)
    return output.type === null && cell.output_data === '0x' && lock.code_hash === funding.code_hash &&
      lock.hash_type === funding.hash_type && lock.args === funding.args && quantity(output.capacity) >= 400n * ckb &&
      tip >= quantity(cell.block_number) + 2n
  })
}

export async function confirmFunding(file: string) {
  check(process.env.QUORATE_ENABLE_TESTNET === '1')
  const { db, funding, player } = deviceBinding(file)
  try {
    await player.verify()
    const funded = await grantUnspent(funding)
    if (funded) db.prepare('UPDATE onboarding SET funded=1 WHERE id=1').run()
    return funded
  } finally {
    db.close()
  }
}

type Journal = ReturnType<typeof deviceBinding>['db']

// The operator and wallet run in separate processes. Serialize a withdrawal
// with the venue's durable acceptance intent before either side takes action.
function guardOpening<T>(db: Journal, file: string, run: () => T) {
  db.exec('BEGIN IMMEDIATE')
  try {
    check(!existsSync(`${file}.accept`) && !existsSync(`${file}.channel`), 'DEVICE_ACCEPTANCE_RECORDED')
    check(db.prepare('SELECT funded FROM onboarding WHERE id=1 AND invitation IS NULL').get()?.funded === 1)
    db.exec('CREATE TABLE IF NOT EXISTS withdrawn_openings (id TEXT PRIMARY KEY)')
    const result = run()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export async function checkOpening(file: string, temporary: unknown, withdraw: boolean) {
  check(process.env.QUORATE_ENABLE_TESTNET === '1')
  const id = hash(temporary)
  const { db, venue, player, funding } = deviceBinding(file)
  try {
    const recorded = () => existsSync(`${file}.accept`) || existsSync(`${file}.channel`)
    if (recorded() || db.prepare('SELECT funded FROM onboarding WHERE id=1 AND invitation IS NULL').get()?.funded !== 1)
      return false
    const [info] = await Promise.all([venue.identity(), player.verify()])
    if (quantity(info.auto_accept_channel_ckb_funding_amount) !== 0n) return false
    const [mine, pending, history, peers] = await Promise.all([
      channels(player, venue.key, false), channels(venue, player.key, true),
      venue.rpc('list_channels', { include_closed: true }), venue.rpc('list_peers'),
    ])
    const existing = record(history).channels
    const connected = record(peers).peers
    check(Array.isArray(existing) && Array.isArray(connected))
    if (pending.length || existing.some(c => record(c).pubkey === player.key) ||
      !connected.some(p => record(p).pubkey === player.key) || mine.length > 1) return false
    const [c] = mine
    if (c && (c.channel_id !== id || c.is_acceptor !== false || c.is_public !== false || c.is_one_way !== false ||
      c.funding_udt_type_script !== null || c.channel_outpoint || record(c.state).state_name !== 'NegotiatingFunding' ||
      !['OUR_INIT_SENT', 'OUR_INIT_SENT|INIT_SENT'].includes(String(record(c.state).state_flags)) ||
      quantity(c.created_at) + 60000n > BigInt(Date.now()) || quantity(c.remote_balance) !== 0n ||
      quantity(c.local_balance) !== 200n * ckb)) return false
    if (!withdraw) return !recorded()
    if (!await grantUnspent(funding)) return false
    const [offers, live] = await Promise.all([channels(venue, player.key, true), channels(venue, player.key, false)])
    if (offers.length || live.length) return false
    return guardOpening(db, file, () => {
      db.prepare('INSERT OR IGNORE INTO withdrawn_openings VALUES(?)').run(id)
      return true
    })
  } finally { db.close() }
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
    guardOpening(db, file, () => {
      check(!db.prepare('SELECT 1 FROM withdrawn_openings WHERE id=?').get(id), 'DEVICE_WITHDRAWN')
      writeFileSync(`${file}.accept`, id, { mode: 0o600, flag: 'wx' })
    })
    const result = record(await venue.rpc('accept_channel', {
      temporary_channel_id: id, funding_amount: hex(150n * ckb),
    }))
    writeFileSync(`${file}.channel`, hash(result.channel_id), { mode: 0o600, flag: 'wx' })
    return true
  } finally {
    db.close()
  }
}

async function checkChannel(file: string, nodes: ReturnType<typeof registered>['nodes']) {
  const port = createFiber(nodes, testnetChain)
  await port.ready('P10', 'V', 9n * ckb)
  await port.ready('V', 'P10', 9n * ckb)
  const snapshot = await port.snapshot('P10', 'V')
  check(snapshot.channelId === acceptedChannel(file), 'DEVICE_CHANNEL_CHANGED')
}

export async function ready(file: string) {
  const journal = deviceJournal(file)
  try {
    await checkChannel(file, registered(journal).nodes)
    return true
  } finally { journal.db.close() }
}

// No codes, public keys, payment hashes, balances or invitation URLs leave the
// operator process. The local journal alone cannot prove a wallet is online.
export async function deviceStatus(file: string) {
  const journal = deviceJournal(file)
  const { row, db, config } = journal
  try {
    const setup = db.prepare('SELECT funded, invitation IS NOT NULL AS published FROM onboarding WHERE id=1').get()
    check(setup && (setup.funded === 0 || setup.funded === 1))
    const report = (stage: string) => ({
      stage, ready: stage === 'ready', funded: setup.funded === 1, invitationPublished: setup.published === 1,
    })
    if (!row.auth) {
      check(!row.pubkey && !row.funding && !setup.funded && !setup.published)
      return report(pairingOpen(config) ? 'awaiting-pairing' : 'expired')
    }
    if (!row.pubkey && !row.funding) return report('registering')
    const { player, venue, nodes } = registered(journal)
    const accepted = existsSync(`${file}.accept`)
    const recorded = existsSync(`${file}.channel`)
    if (accepted && !recorded) return report('acceptance-unresolved')
    check(!recorded || (accepted && setup.funded))
    try {
      await player.verify()
    } catch (error) {
      if (error instanceof FiberError && ['FIBER_HTTP', 'FIBER_UNREACHABLE'].includes(error.code))
        return report('wallet-unreachable')
      throw error
    }
    if (!setup.funded) return report('awaiting-funding')
    const list = await channels(player, venue.key, false)
    check(list.length <= 1)
    if (!recorded) return report(list.length ? 'channel-requested' : 'funded')
    check(list.length === 1 && hash(list[0].channel_id) === acceptedChannel(file), 'DEVICE_CHANNEL_CHANGED')
    if (record(list[0].state).state_name !== 'ChannelReady') return report('confirming')
    await checkChannel(file, nodes)
    return report('ready')
  } finally { db.close() }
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
    if (command === 'status' && process.argv.length === 4) return deviceStatus(file)
    if (command === 'renew' && profile === '--apply' && process.argv.length === 5) {
      await renewPairing(file)
      return true
    }
    if (command === 'funded') return confirmFunding(file)
    if (command === 'check') return ready(file)
    if (command === 'accept' && profile === '--approve-150-test-ckb') return accept(file)
    if (command === 'invite') { await publishInvitation(file, profile, id); return true }
    throw new Error('Unknown operation.')
  }
  run().then(ok => {
    if (typeof ok === 'object') {
      if (!ok.ready) process.exitCode = 2
      process.stdout.write(`${JSON.stringify(ok)}\n`)
      return
    }
    if (!ok) process.exitCode = 2
    process.stdout.write(ok ? 'Device check completed.\n' : 'Waiting for the browser channel.\n')
  }).catch(() => { process.stderr.write('Check the device binding, channel and local records.\n'); process.exitCode = 1 })
}
