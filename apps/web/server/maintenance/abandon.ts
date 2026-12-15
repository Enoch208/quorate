import { readProfile } from '../payments/config.ts'
import { connect } from '../payments/store.ts'
import { abandon } from './abandon-run.ts'
import { Refusal, requireSafe } from './authority.ts'
import { context } from './private.ts'

const print = (value: unknown) => process.stdout.write(`${JSON.stringify(value)}\n`)

async function main() {
  const [command = 'plan'] = process.argv.slice(2)
  requireSafe(process.argv.length <= 3 && ['plan','audit','--apply'].includes(command),'INVALID_ARGUMENTS')
  const mode = command === '--apply' ? 'apply' : command === 'audit' ? 'audit' : 'plan'
  if (mode === 'apply') requireSafe(process.env.QUORATE_ENABLE_TESTNET === '1' &&
    process.env.QUORATE_ENABLE_MAINTENANCE === '1' && process.env.QUORATE_ENABLE_ABANDON === '1','F28_DISABLED')
  const p = readProfile()
  const db = connect(p.database)
  let stopped = false
  process.once('SIGTERM',() => { stopped=true })
  process.once('SIGINT',() => { stopped=true })
  try {
    const ctx = context(db,p)
    if (mode !== 'apply') return print(await abandon(ctx,{mode}))
    const lock = `rehearse/${p.pool}`
    const session = await db.reserve()
    try {
      const [result] = await session`SELECT pg_try_advisory_lock(hashtextextended(${lock},0)) AS acquired`
      requireSafe(result.acquired,'REHEARSAL_BUSY')
      print(await abandon(ctx,{mode,stopped:()=>stopped,print}))
    } finally {
      await session`SELECT pg_advisory_unlock(hashtextextended(${lock},0))`
      session.release()
    }
  } finally { await db.end() }
}

main().catch(error => {
  process.stderr.write(`${error instanceof Refusal ? error.message : 'F28 interrupted. Check the original run.'}\n`)
  process.exitCode = 1
})
