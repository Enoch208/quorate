import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { walletDestinations } from '../apps/web/server/device/records.ts'

test('wallet setup distinguishes the latest approval from a new invitation and a later refusal', t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec('CREATE TABLE onboarding(id INTEGER PRIMARY KEY, funded INTEGER, invitation TEXT)')
  db.exec('CREATE TABLE decisions(decision TEXT, game TEXT, recorded INTEGER)')
  const origin = 'https://phone.example.test'
  const game = 'ba'.repeat(24)
  const next = 'ab'.repeat(24)
  db.prepare('INSERT INTO onboarding VALUES (1,1,?)').run(next)
  const insert = db.prepare('INSERT INTO decisions VALUES (?,?,?)')
  assert.equal(walletDestinations(db, origin).receipt, undefined)
  insert.run('approved', next, 100)
  insert.run('approved', game, 110)
  insert.run('refused', next, 120)
  assert.deepEqual(walletDestinations(db, origin), { funded: true, invite: `${origin}/dashboard/testnet/${next}`, receipt: game })
  assert.deepEqual(walletDestinations(db), { funded: true, invite: null })
  insert.run('approved', 'https://unrelated.example/', 130)
  assert.equal(walletDestinations(db, origin).receipt, undefined)
})
