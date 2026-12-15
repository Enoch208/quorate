import { closeSync, constants, fstatSync, openSync, readFileSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { check, endpoint, FiberError, record } from '../fiber/rpc.ts'
import { connect } from '../payments/store.ts'
import { checkPins, type Pins } from './proof.ts'
import { rebate } from './rebate.ts'

function file(path: unknown, optional = false): unknown {
  check(typeof path === 'string' && isAbsolute(path),'HOSTED_PRIVATE_PATH')
  let fd: number
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  } catch (err) {
    if (optional && (err as NodeJS.ErrnoException).code === 'ENOENT') return
    throw new FiberError('HOSTED_PRIVATE_FILE')
  }
  try {
    const info = fstatSync(fd)
    check(info.isFile() && info.uid === process.getuid?.() && !(info.mode & 0o077) &&
      info.size > 0 && info.size <= 65536,'HOSTED_FILE_PERMISSIONS')
    return JSON.parse(readFileSync(fd,'utf8'))
  } finally { closeSync(fd) }
}

async function main() {
  const [mode='plan',flag] = process.argv.slice(2)
  check(mode === 'plan' || mode === 'send' || mode === 'check','HOSTED_MODE')
  if (mode === 'send') check(process.argv.length === 4 && flag === '--apply' &&
    process.env.QUORATE_ENABLE_TESTNET === '1','HOSTED_DISABLED')
  else check(process.argv.length <= 3,'HOSTED_MODE')
  const raw = record(file(process.env.QUORATE_HOSTED_PAYOUT))
  const pins = raw as Pins
  checkPins(pins)
  const database = raw.database
  check(typeof database === 'string' && /^postgres(ql)?:\/\//.test(database) &&
    raw.invoiceFile !== raw.receiptFile,'HOSTED_PROFILE')
  const venue = endpoint(pins.venue)
  const pending = mode === 'check' ? undefined : file(raw.invoiceFile)
  const receipt = mode === 'plan' ? undefined : file(raw.receiptFile,true)
  const db = connect(database)
  try {
    const result = await rebate({ db,pins,venue,pending,receipt,approval:process.env.QUORATE_HOSTED_APPROVAL },mode)
    process.stdout.write(`${JSON.stringify(result)}\n`)
  } finally {
    await db.end()
  }
}

main().catch(error => {
  const message = error instanceof FiberError ? error.code : 'Hosted payout unavailable. Check the original claim.'
  process.stderr.write(`${message}\n`)
  process.exitCode = 1
})
