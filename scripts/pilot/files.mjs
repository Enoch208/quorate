import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { existsSync, linkSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { ownerOnly } from '../../apps/web/server/signer/config.ts'

export const secret = (size = 16) => randomBytes(size).toString('hex')
export function read(path) {
  ownerOnly(path)
  return readFileSync(path, 'utf8').trim()
}
export const json = path => JSON.parse(read(path))

// A crash must never leave a truncated binding or silently regenerate a grant.
export function create(path, value) {
  const pending = `${path}.${secret()}`
  writeFileSync(pending, JSON.stringify(value), { flag: 'wx', mode: 0o600, flush: true })
  try { linkSync(pending, path) } finally { unlinkSync(pending) }
  return path
}
export function pinned(path, value) {
  if (!existsSync(path)) create(path, value)
  assert.deepEqual(json(path), value)
  return path
}
