import { lstatSync, readFileSync } from 'node:fs'
import { createFiber, testnetChain } from '../fiber/index.ts'
import { digest } from '../payments/config.ts'
import { type Context, requireSafe } from './authority.ts'

function local(path?: string) {
  requireSafe(path, 'PRIVATE_FILE_REQUIRED')
  const file = lstatSync(path)
  requireSafe(file.isFile() && file.uid === process.getuid?.() && !(file.mode & 0o077), 'PRIVATE_FILE_REQUIRED')
  return readFileSync(path, 'utf8')
}

export function context(db: Context['db'], p: Context['p']): Context {
  const operator = local(process.env.QUORATE_POOL_OPERATOR)
  requireSafe(digest(operator.trim()) === process.env.QUORATE_POOL_OPERATOR_SHA256, 'OPERATOR_CHANGED')
  const grant = JSON.parse(local(process.env.QUORATE_POOL_MANIFEST))
  return { db, p, operator, grant, port: createFiber(p.nodes,testnetChain) }
}
