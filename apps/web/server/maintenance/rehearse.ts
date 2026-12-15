import { readProfile } from '../payments/config.ts'
import { connect, migrate } from '../payments/store.ts'
import { Refusal, requireSafe } from './authority.ts'
import { context } from './private.ts'
import { rehearse } from './rehearsal.ts'

const print = (value: unknown) => process.stdout.write(`${JSON.stringify(value)}\n`)

async function main() {
  const [command = 'plan', end] = process.argv.slice(2)
  requireSafe(process.argv.length <= 4 && ['plan','audit','--apply'].includes(command) &&
    (!end || /^[1-9][0-9]?$/.test(end)), 'INVALID_ARGUMENTS')
  const mode = command === '--apply' ? 'apply' : command === 'audit' ? 'audit' : 'plan'
  if (mode === 'apply') requireSafe(process.env.QUORATE_ENABLE_TESTNET === '1' &&
    process.env.QUORATE_ENABLE_MAINTENANCE === '1','MAINTENANCE_DISABLED')
  const p = readProfile()
  const db = connect(p.database)
  let stopped = false
  process.once('SIGTERM',() => { stopped=true })
  process.once('SIGINT',() => { stopped=true })
  try {
    const ctx = context(db,p)
    if (mode === 'apply') await migrate(db)
    const session = await db.reserve()
    const lock = `rehearse/${p.pool}`
    try {
      if (mode === 'apply') {
        const [result] = await session`SELECT pg_try_advisory_lock(hashtextextended(${lock},0)) AS acquired`
        requireSafe(result.acquired,'REHEARSAL_BUSY')
      }
      print(await rehearse(ctx,{ mode,until:end ? Number(end) : 27,stopped:()=>stopped,print }))
    } finally {
      if (mode === 'apply') await session`SELECT pg_advisory_unlock(hashtextextended(${lock},0))`
      session.release()
    }
  } finally {
    await db.end()
  }
}

main().catch(error => {
  process.stderr.write(`${error instanceof Refusal ? error.message : 'Rehearsal interrupted. Check the original run.'}\n`)
  process.exitCode = 1
})
