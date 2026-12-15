import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readProfile } from './config.ts'
import { validApprovalKey } from './mandate-signature.ts'
import { standingAgent, workerNodes } from './standing-config.ts'
import { availableForRegistration } from './standing-log.ts'
import { standingStatus } from './standing-status.ts'
import { connect, migrate } from './store.ts'

export async function prepare(source: string, destination: string, actor: string, origin: string) {
  const p = readProfile(source)
  if (p.standing || p.slot?.exactEight || p.practiceDigest || !/^P0[2-9]$/.test(actor) || (!p.operatorDesk && !p.inventory))
    throw new Error('Choose an unused player wallet and a profile with a venue calendar.')
  const raw = JSON.parse(readFileSync(source, 'utf8'))
  const node = raw.nodes[actor]
  const db = connect(p.database)
  try {
    await migrate(db)
    if (!await availableForRegistration(db, node.key))
      throw new Error('Use a fresh wallet. This key already belongs to a demo pool or a weekly registration.')
  } finally {
    await db.end()
  }
  raw.nodes[actor] = { key: node.key, url: 'standing://private' }
  raw.standing = { actor, origin }
  mkdirSync(destination, { mode: 0o700 })
  const save = (name: string, data: unknown) =>
    writeFileSync(resolve(destination, name), JSON.stringify(data), { flag: 'wx', mode: 0o600 })
  save('registration.json', raw)
  const next = readProfile(resolve(destination, 'registration.json'))
  const agent = standingAgent(next, actor)
  if (!agent) throw new Error('Check the standing wallet profile.')
  save('agent-registration.json', {
    ...agent, payee: next.nodes.V.key, url: node.url, token: node.token,
  })
}

export function register(directory: string, publicFile: string) {
  const p = readProfile(resolve(directory, 'registration.json'))
  if (!p.standing || p.standing.approvalKey) throw new Error('Choose a fresh registration.')
  const path = resolve(directory, 'agent-registration.json')
  const stat = lstatSync(path)
  if (!stat.isFile() || stat.uid !== process.getuid?.() || stat.mode & 0o077)
    throw new Error('Check agent registration permissions.')
  const raw = JSON.parse(readFileSync(resolve(directory, 'registration.json'), 'utf8'))
  const worker = JSON.parse(readFileSync(path, 'utf8'))
  const pin = readFileSync(publicFile, 'utf8').trim()
  if (!validApprovalKey(pin)) throw new Error('Choose the public approval key from the player’s browser.')
  raw.standing.approvalKey = pin
  worker.approvalKey = pin
  const file = resolve(directory, 'private-node.json')
  writeFileSync(file, JSON.stringify(worker), { flag: 'wx', mode: 0o600 })
  workerNodes({ ...p, standing: raw.standing }, file)
  writeFileSync(resolve(directory, 'profile.json'), JSON.stringify(raw), { flag: 'wx', mode: 0o600 })
}

async function main() {
  const [mode, dir, first, second, ...extra] = process.argv.slice(2)
  if (mode === 'status' && dir === undefined) {
    try {
      const p = readProfile()
      if (!p.standing) throw new Error()
      const db = connect(p.database)
      try {
        process.stdout.write(`${JSON.stringify(await standingStatus(db, p))}\n`)
      } finally {
        await db.end()
      }
    } catch {
      throw new Error('Check the private weekly profile and payment journal.')
    }
    return
  }
  if (!dir || !first || extra.length) throw new Error('Choose status or provide registration arguments.')
  if (mode === 'prepare' && second && process.env.QUORATE_FIBER_CONFIG) {
    await prepare(process.env.QUORATE_FIBER_CONFIG, dir, first, second)
    process.stdout.write('Prepared registration.json. Register the public approval key from the dedicated browser. No payments enabled.\n')
    return
  }
  if (mode === 'register' && !second) {
    register(dir, first)
    process.stdout.write('Created profile.json and private-node.json. Auto-join still requires a signed schedule.\n')
    return
  }
  throw new Error('Use prepare DIRECTORY PLAYER ORIGIN or register DIRECTORY PUBLIC_KEY_FILE.')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    process.stderr.write(error.constructor === Error ? `${error.message}\n` : 'Standing registration unavailable. Check files and database.\n')
    process.exitCode = 1
  })
}
