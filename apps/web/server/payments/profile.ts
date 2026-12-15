import { randomBytes } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { inspectNode, testnetChain } from '../fiber/index.ts'
import { digest, identities, readProfile } from './config.ts'

const random = () => randomBytes(32).toString('hex')

async function profile() {
  const directory = process.argv[2]
  if (!directory || !isAbsolute(directory)) throw new Error('Choose the absolute node directory.')
  const stat = lstatSync(directory)
  if (!stat.isDirectory() || stat.mode & 0o077 || stat.uid !== process.getuid?.()) {
    throw new Error('A private directory owned by the current user is required.')
  }
  const manifest = JSON.parse(readFileSync(join(directory, 'testnet.json'), 'utf8'))
  const { base, profile } = manifest
  if (!Number.isSafeInteger(base) || base < 1024 || base > 65514 || !['full', 'pair'].includes(profile)) {
    throw new Error('Check the node manifest.')
  }
  const database = process.env.QUORATE_POSTGRES
  const slot = {
    venue: process.env.QUORATE_VENUE,
    startsAt: process.env.QUORATE_KICKOFF,
    deadline: process.env.QUORATE_CLOSE,
  }
  if (
    !database ||
    !/^postgres(ql)?:\/\//.test(database) ||
    !slot.venue?.trim() ||
    slot.venue.trim().length < 2 ||
    slot.venue.length > 80 ||
    !slot.startsAt ||
    !slot.deadline ||
    !slot.startsAt.endsWith('Z') ||
    !slot.deadline.endsWith('Z') ||
    !(Date.parse(slot.startsAt) > Date.parse(slot.deadline) && Date.parse(slot.deadline) > Date.now())
  ) {
    throw new Error('Set the private PostgreSQL URL, venue, UTC kickoff and future UTC deadline.')
  }
  const config = join(directory, 'profile.json')
  const file = join(directory, 'access.json')
  if (existsSync(config) || existsSync(file))
    throw new Error('A profile or access file already exists. Preserve it for recovery.')
  const nodes: Record<string, { url: string; key: string }> = {}
  const codes: Record<string, string> = {}
  const access: Record<string, string> = {}
  const ids = profile === 'pair' ? identities.slice(0, 2) : identities
  for (const [index, actor] of ids.entries()) {
    const url = `http://127.0.0.1:${base + index * 2}`
    const { key, address } = await inspectNode(url)
    if (!address || Object.values(nodes).some(n => n.key === key)) throw new Error('Check each funding identity.')
    nodes[actor] = { url, key }
    access[actor] = random()
    codes[actor] = digest(access[actor])
    process.stdout.write(`${actor} testnet funding address  ${address}\n`)
  }
  const options = { flag: 'wx', mode: 0o600 }
  writeFileSync(file, JSON.stringify(access, null, 2), options)
  writeFileSync(
    config,
    JSON.stringify({ chain: testnetChain, database, slot, key: random(), nodes, codes }, null, 2),
    options,
  )
  readProfile(config, profile === 'pair')
  process.stdout.write('Saved private profile.json and access.json. No channel was opened or payment sent.\n')
}

profile().catch(() => {
  process.stderr.write(
    'Could not prepare a profile. Check the local nodes, slot settings and private directory. Preserve any existing files.\n',
  )
  process.exitCode = 1
})
