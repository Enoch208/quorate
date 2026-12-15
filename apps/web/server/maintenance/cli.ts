import { setTimeout as wait } from 'node:timers/promises'
import { context } from './private.ts'
import { readProfile } from '../payments/config.ts'
import { connect, migrate } from '../payments/store.ts'
import { Refusal, requireSafe, type Scenario } from './authority.ts'
import { health, start, stop } from './pool.ts'
import { sweep } from './worker.ts'

function print(value: unknown) {
  process.stdout.write(`${JSON.stringify(value)}\n`)
}

async function main() {
  const [command = 'plan', mode, scenario, key] = process.argv.slice(2)
  requireSafe(['plan','health','receipt','stop','start','apply','worker'].includes(command), 'INVALID_MODE')
  const writes = ['stop','start','apply','worker'].includes(command)
  requireSafe(!writes || mode === '--apply', 'EXPLICIT_APPROVAL_REQUIRED')
  requireSafe(!writes || command === 'stop' || (process.env.QUORATE_ENABLE_TESTNET === '1' &&
    process.env.QUORATE_ENABLE_MAINTENANCE === '1'), 'MAINTENANCE_DISABLED')
  const p = readProfile()
  const db = connect(p.database)
  try {
    if (writes) await migrate(db)
    if (command === 'stop') {
      await stop(db,p.pool)
      return print({ status: 'stopped' })
    }
    if (command === 'receipt') {
      requireSafe(mode && /^[a-f0-9]{48}$/.test(mode), 'RUN_REQUIRED')
      const [run] = await db`SELECT run,scenario,source_digest,receipt,state FROM q_demo_runs
        WHERE pool=${p.pool} AND run=${mode} AND receipt IS NOT NULL`
      requireSafe(run, 'NO_SEALED_RECEIPT')
      const credits = await db`SELECT actor,amount::text,status,verified,proof FROM q_demo_credits
        WHERE run=${mode} ORDER BY actor`
      return print({ run: run.run, state: run.state, source: run.source_digest,
        business: JSON.parse(run.receipt), maintenance: credits.map(c => ({ ...c, proof: c.proof && JSON.parse(c.proof) })) })
    }
    const ctx = context(db,p)
    if (command === 'health') return print(await health(ctx,(mode ?? 'A') as Scenario))
    if (command === 'start') {
      requireSafe(scenario && key, 'SCENARIO_AND_REQUEST_REQUIRED')
      return print(await start(ctx,key,scenario as Scenario))
    }
    if (command !== 'worker') return print(await sweep(ctx,command === 'apply'))
    let closing = false
    const end = () => { closing = true }
    process.once('SIGINT',end)
    process.once('SIGTERM',end)
    while (!closing) {
      const current = context(db,p)
      try {
        requireSafe(process.env.QUORATE_ENABLE_MAINTENANCE === '1', 'MAINTENANCE_DISABLED')
        const result = await sweep(current,true)
        print(result)
        await wait(result.status === 'verified' ? 100 : 5000)
      } catch (error) {
        print({ status: 'fenced', reason: error instanceof Refusal ? error.message : 'REVIEW_REQUIRED' })
        await wait(5000)
      }
    }
  } finally {
    await db.end()
  }
}

main().catch(error => {
  process.stderr.write(`${error instanceof Refusal ? error.message : 'Maintenance unavailable. Check the isolated test profile.'}\n`)
  process.exitCode = 1
})
