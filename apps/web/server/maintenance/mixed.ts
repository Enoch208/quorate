import { closeSync, constants, fstatSync, openSync, readFileSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { readProfile } from '../payments/config.ts'
import { connect } from '../payments/store.ts'
import { Refusal, requireSafe } from './authority.ts'
import { checkTicket, negative, terms, type Ticket } from './mixed-authority.ts'
import { context } from './private.ts'

function privateJson(path?:string) {
  requireSafe(path && isAbsolute(path),'F29_PRIVATE_FILE_REQUIRED')
  const fd = openSync(path,constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const st = fstatSync(fd)
    requireSafe(st.uid === process.getuid?.() && st.nlink === 1 && st.isFile() &&
      !(st.mode & 0o077) && st.size <= 65536,'F29_PRIVATE_FILE_REQUIRED')
    return JSON.parse(readFileSync(fd,'utf8'))
  } finally { closeSync(fd) }
}

async function main() {
  const [command='plan', approval] = process.argv.slice(2)
  const writes = ['prepare','advance','recycle'].includes(command)
  requireSafe(process.argv.length<=4 && (writes ? approval === '--apply' :
    !approval && ['terms','negative','audit','plan'].includes(command)),'F29_ARGUMENTS')
  requireSafe(!writes || (process.env.QUORATE_ENABLE_TESTNET === '1' &&
    process.env.QUORATE_ENABLE_MAINTENANCE === '1'),'MAINTENANCE_DISABLED')
  const p = readProfile()
  const db = connect(p.database)
  try {
    const ctx = context(db,p)
    if (command==='terms') return terms(ctx)
    if (command==='negative') return await negative(ctx,privateJson(process.env.QUORATE_F29_NEGATIVES))
    const ticket:Ticket = privateJson(process.env.QUORATE_F29_BOOKING)
    checkTicket(ctx,ticket)
    const { mixed } = await import('./mixed-run.ts')
    if (!writes) return await mixed(ctx,ticket,command)
    const session = await db.reserve()
    const lock = 'rehearse/' + p.pool
    try {
      const [row] = await session`SELECT pg_try_advisory_lock(hashtextextended(${lock},0)) AS acquired`
      requireSafe(row.acquired,'REHEARSAL_BUSY')
      return await mixed(ctx,ticket,command)
    } finally {
      await session`SELECT pg_advisory_unlock(hashtextextended(${lock},0))`
      session.release()
    }
  } finally { await db.end() }
}

if (import.meta.main) main().then(value => {
  process.stdout.write(JSON.stringify(value)+'\n')
}).catch(error => {
  process.stderr.write((error instanceof Refusal ? error.message : 'F29 stopped. Check the original practice run.')+'\n')
  process.exitCode=1
})
