import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { deviceStatus } from '../../apps/web/server/device/provision.ts'
import { acceptOffer, checkGrant, invite, reserveGrant, verifyGrant } from './access.mjs'
import { activate, active, installation, openSeat, prepare, renew, requireSeat, startWallet, verifyPool } from './seat.mjs'

const commands = {
  init: '--isolated-testnet',
  wallet: undefined,
  renew: '--unused-only',
  status: undefined,
  reserve: '--approve-400-test-ckb',
  funded: undefined,
  accept: '--approve-150-test-ckb',
  activate: undefined,
  serve: undefined,
  invite: '--open-practice',
}

function run(tasks, profile) {
  const children = new Set()
  let stopping = false
  function stop(code) {
    if (stopping) return
    stopping = true
    process.exitCode = code
    for (const proc of children) proc.kill('SIGTERM')
  }
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.once(signal, () => stop(0))
  for (const [file, arg] of tasks) {
    const script = fileURLToPath(new URL(`../../apps/web/server/${file}.ts`, import.meta.url))
    const env = { ...process.env }
    if (arg === 'worker') env.QUORATE_FIBER_CONFIG = profile
    const proc = spawn(process.execPath, [script, arg], { env, stdio: ['ignore', 'inherit', 'inherit'] })
    children.add(proc)
    proc.once('error', () => stop(1))
    proc.once('exit', () => {
      children.delete(proc)
      stop(1)
    })
  }
}

export async function command(args) {
  const [action, root, approval] = args
  requireSeat(Object.hasOwn(commands, action) && args.length === (commands[action] ? 3 : 2) &&
    approval === commands[action], 'INVALID_COMMAND_OR_APPROVAL')
  const host = process.env.PGHOST
  requireSeat(process.env.QUORATE_ENABLE_TESTNET === '1' && !process.env.PGHOSTADDR &&
    (!host || ['localhost', '127.0.0.1', '::1'].includes(host) || (host.startsWith('/') && !host.includes(','))) &&
    !['QUORATE_FIBER_CONFIG', 'QUORATE_STANDING_NODE', 'QUORATE_RENEW_UNUSED_PAIRING', 'QUORATE_POSTGRES']
      .some(name => process.env[name]), 'DEDICATED_TESTNET_ENVIRONMENT_REQUIRED')
  if (action === 'init') {
    const s = installation(root)
    await prepare(s)
    return { stage: 'prepared', pairing: 'seat/pair.json' }
  }
  const s = openSeat(root)
  if (action === 'status') return deviceStatus(s.device)
  await verifyPool(s)
  if (action === 'renew') {
    await renew(s)
    return { stage: 'renewed', pairing: 'seat/pair.json' }
  }
  if (action === 'wallet') {
    startWallet(s)
    run([['device/index', s.device]])
    return
  }
  if (action === 'reserve') {
    await reserveGrant(s)
    return { stage: 'grant-reserved', request: 'seat/grant-request.json', broadcast: false }
  }
  if (action === 'funded') {
    await verifyGrant(s)
    return { stage: 'confirmed-test-cell' }
  }
  if (action === 'accept') {
    await acceptOffer(s)
    return { stage: 'acceptance-submitted' }
  }
  checkGrant(s)
  if (action === 'serve') {
    active(s)
    run([['payments/worker', 'worker'], ['phone/index', `${s.dir}/phone.json`],
      ['phone/desk', `${s.dir}/desk.json`]], s.profile)
    return
  }
  requireSeat((await deviceStatus(s.device)).ready, 'WAIT_FOR_CHANNEL')
  if (action === 'activate') {
    activate(s)
    return { stage: 'configured', player: 'seat/player.json', operator: 'seat/staff.json' }
  }
  return invite(s)
}

if (import.meta.main) {
  process.umask(0o077)
  command(process.argv.slice(2)).then(result => {
    if (result) process.stdout.write(`${JSON.stringify(result)}\n`)
  }).catch(error => {
    const message = /^[A-Z][A-Z_]{2,63}$/.test(error.message) ? error.message : 'CHECK_PRIVATE_INSTALLATION'
    process.stderr.write(`Reviewer setup paused (${message}). Keep the original wallet and grant records.\n`)
    process.exitCode = 1
  })
}
