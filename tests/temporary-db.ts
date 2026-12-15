import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { after, before } from 'node:test'
import { connect, type DB, migrate } from '../apps/web/server/payments/store.ts'

const dir = mkdtempSync('/tmp/quorate-pg-')
const pg = ['-D', `${dir}/db`]
export let db: DB
let started = false
before(async () => {
  execFileSync('initdb', [...pg, '-U', 'quorate', '--no-locale', '-E', 'UTF8', '-A', 'trust'])
  execFileSync('pg_ctl', [...pg, '-l', `${dir}/log`, '-o', `-k ${dir} -c listen_addresses='' -p 55771`, 'start'])
  started = true
  process.env.PGHOST = dir
  process.env.PGPORT = '55771'
  process.env.PGUSER = 'quorate'
  db = connect('postgres:///postgres')
  await migrate(db)
})
after(async () => {
  if (db) await db.end()
  if (started) execFileSync('pg_ctl', [...pg, 'stop'])
  rmSync(dir, { recursive: true, force: true })
})

export async function reconnect() {
  await db.end()
  db = connect('postgres:///postgres')
}
