import { randomBytes } from 'node:crypto'
import { closeSync, fsyncSync, lstatSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import { dirname } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { isDeepStrictEqual } from 'node:util'
import { check } from '../fiber/rpc.ts'
import { ownerOnly } from '../signer/config.ts'
import { deviceJournal, pairingOpen, scopeFor } from './records.ts'

type Settings = ReturnType<typeof deviceJournal>['config']
const lifetime = 12 * 60 * 60 * 1000

// Both callers own the loopback gateway port. Check and rotate synchronously
// under the binding lock, so no session can claim the old grant mid-rotation.
function replaceUnused(file: string, config: Settings, db: DatabaseSync) {
  ownerOnly(dirname(file), true)
  ownerOnly(file)
  ownerOnly(`${file}.sqlite`)
  check(typeof config.code === 'string' && /^[a-f0-9]{32}$/.test(config.code) && !pairingOpen(config), 'DEVICE_GRANT_ACTIVE')
  db.exec('BEGIN IMMEDIATE')
  try {
    check(db.prepare(`SELECT
      (SELECT count(*) FROM binding) = 1 AND
      EXISTS(SELECT 1 FROM binding WHERE id=1 AND scope=? AND auth IS NULL AND pubkey IS NULL AND funding IS NULL) AND
      (SELECT count(*) FROM onboarding) = 1 AND
      EXISTS(SELECT 1 FROM onboarding WHERE id=1 AND funded=0 AND invitation IS NULL) AND
      NOT EXISTS(SELECT 1 FROM decisions) AS unused`).get(scopeFor(config))?.unused === 1, 'DEVICE_ALREADY_USED')
    for (const suffix of ['.accept', '.channel']) {
      check(!lstatSync(file + suffix, { throwIfNoEntry: false }), 'DEVICE_ALREADY_USED')
    }
    check(isDeepStrictEqual(JSON.parse(readFileSync(file, 'utf8')), config), 'DEVICE_CONFIG_CHANGED')
    const code = randomBytes(16).toString('hex')
    const pairUntil = Date.now() + lifetime
    const tmp = `${file}.${randomBytes(12).toString('hex')}.tmp`
    const fd = openSync(tmp, 'wx', 0o600)
    try {
      try {
        writeFileSync(fd, `${JSON.stringify({ ...config, code, pairUntil }, null, 2)}\n`)
        fsyncSync(fd)
      } finally {
        closeSync(fd)
      }
      renameSync(tmp, file)
    } catch (error) {
      unlinkSync(tmp)
      throw error
    }
    // Publish the new grant to /session only after its durable replacement.
    config.code = code
    config.pairUntil = pairUntil
  } finally {
    db.exec('ROLLBACK')
  }
}

// The only in-service caller starts after binding its own gateway. Stop on
// first authentication, even if identity registration and funding are pending.
export function watchPairing(file: string, config: Settings, db: DatabaseSync, gateway: Server) {
  if (process.env.QUORATE_RENEW_UNUSED_PAIRING !== '1') return () => {}
  check(process.env.QUORATE_ENABLE_TESTNET === '1')
  let timer: NodeJS.Timeout | undefined
  function stop() {
    clearTimeout(timer)
    gateway.off('close', stop)
  }
  function refresh() {
    if (db.prepare('SELECT auth FROM binding WHERE id=1').get()?.auth !== null) return stop()
    const address = gateway.address()
    check(address && typeof address === 'object' && address.address === '127.0.0.1' &&
      address.port === config.gatewayPort, 'DEVICE_GATEWAY_CHANGED')
    check(config.pairUntil !== undefined, 'DEVICE_PAIRING_EXPIRY')
    if (!pairingOpen(config)) replaceUnused(file, config, db)
    timer = setTimeout(() => {
      try {
        refresh()
      } catch {
        stop()
        process.stderr.write('Unused device grant expired. Check the private device configuration and journal.\n')
      }
    }, Math.min(lifetime, Math.max(1, config.pairUntil - Date.now())))
    timer.unref()
  }
  gateway.once('close', stop)
  refresh()
  return stop
}

// A standalone renewal must never change a running service's configuration.
export async function renewPairing(file: string) {
  check(process.env.QUORATE_ENABLE_TESTNET === '1')
  ownerOnly(dirname(file), true)
  ownerOnly(file)
  const before = readFileSync(file, 'utf8')
  const { gatewayPort } = JSON.parse(before)
  check(Number.isInteger(gatewayPort) && gatewayPort >= 1024 && gatewayPort <= 65535)
  const guard = createServer(socket => socket.destroy())
  await new Promise<void>((resolve, reject) => {
    guard.once('error', reject)
    guard.listen({ port: gatewayPort, host: '127.0.0.1', exclusive: true }, resolve)
  })
  try {
    const { db, config } = deviceJournal(file, false)
    try {
      check(readFileSync(file, 'utf8') === before, 'DEVICE_CONFIG_CHANGED')
      replaceUnused(file, config, db)
    } finally {
      db.close()
    }
  } finally {
    guard.close()
  }
}
