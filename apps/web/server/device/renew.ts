import { randomBytes } from 'node:crypto'
import { closeSync, fsyncSync, lstatSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname } from 'node:path'
import { check } from '../fiber/rpc.ts'
import { ownerOnly } from '../signer/config.ts'
import { deviceJournal, pairingOpen } from './records.ts'

// Keep the loopback gateway port reserved throughout the check and replacement.
// A running gateway or another renewal must prevent any change to the grant.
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
      check(config.gatewayPort === gatewayPort && typeof config.code === 'string' &&
        /^[a-f0-9]{32}$/.test(config.code) && !pairingOpen(config), 'DEVICE_GRANT_ACTIVE')
      db.exec('BEGIN IMMEDIATE')
      check(db.prepare(`SELECT
        (SELECT count(*) FROM binding) = 1 AND
        EXISTS(SELECT 1 FROM binding WHERE id=1 AND auth IS NULL AND pubkey IS NULL AND funding IS NULL) AND
        (SELECT count(*) FROM onboarding) = 1 AND
        EXISTS(SELECT 1 FROM onboarding WHERE id=1 AND funded=0 AND invitation IS NULL) AND
        NOT EXISTS(SELECT 1 FROM decisions) AS unused`).get()?.unused === 1, 'DEVICE_ALREADY_USED')
      for (const suffix of ['.accept', '.channel']) {
        check(!lstatSync(file + suffix, { throwIfNoEntry: false }), 'DEVICE_ALREADY_USED')
      }
      ownerOnly(file)
      check(readFileSync(file, 'utf8') === before, 'DEVICE_CONFIG_CHANGED')
      const code = randomBytes(16).toString('hex')
      const pairUntil = Date.now() + 12 * 60 * 60 * 1000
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
    } finally {
      // Closing releases the transaction. No wallet records are modified.
      db.close()
    }
  } finally {
    guard.close()
  }
}
