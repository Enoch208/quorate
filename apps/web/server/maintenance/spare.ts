import { readProfile } from '../payments/config.ts'
import { connect, migrate } from '../payments/store.ts'
import { Refusal, requireSafe } from './authority.ts'
import { context } from './private.ts'
import { drill } from './spare-drill.ts'

const report = (value: object) => process.stdout.write(`${JSON.stringify(value)}\n`)

async function main() {
  const [mode = 'plan'] = process.argv.slice(2)
  const primary = process.env.QUORATE_PRIMARY_POOL
  requireSafe(process.argv.length <= 3 &&
    (mode === 'plan' || mode === 'audit' || mode === '--apply' || mode === '--release'), 'INVALID_MODE')
  requireSafe(process.env.QUORATE_ENABLE_TESTNET === '1' && primary && /^[a-f0-9]{64}$/.test(primary), 'TESTNET_PRIMARY_REQUIRED')
  requireSafe(mode === 'plan' || mode === 'audit' || process.env.QUORATE_ENABLE_MAINTENANCE === '1', 'MAINTENANCE_DISABLED')
  const p = readProfile()
  const db = connect(p.database)
  try {
    if (mode === '--apply') await migrate(db)
    const result = await drill(context(db,p),primary,mode,report)
    report(result)
  } finally {
    await db.end()
  }
}

main().catch(error => {
  report({ status:'queue', reason:error instanceof Refusal ? error.message : 'CHECK_ORIGINAL_HASHES' })
  process.exitCode = 1
})
