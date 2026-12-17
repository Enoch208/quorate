import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { readProfile } from '../../apps/web/server/payments/config.ts'
import { startDesk } from '../../apps/web/server/phone/desk.ts'
import { startOwner } from '../../apps/web/server/pilot/owner.ts'
import { personal } from './device.mjs'
import { weekly } from './weekly.mjs'
import { json, read } from './files.mjs'

process.umask(0o077)
const children = new Set()
let closing = false
function stop(status) {
  if (closing) return
  closing = true
  for (const child of children) child.kill('SIGTERM')
  setTimeout(() => process.exit(status), 3000)
}
function child(args, options = {}) {
  assert(!closing)
  const task = spawn(process.execPath, args, { stdio: 'inherit', env: { ...process.env, ...options } })
  children.add(task)
  task.once('exit', () => {
    children.delete(task)
    if (!closing) stop(1)
  })
}
function worker(path, standing) {
  const options = { QUORATE_FIBER_CONFIG: path }
  if (standing) options.QUORATE_STANDING_NODE = standing
  child(['apps/web/server/payments/worker.ts', 'worker'], options)
}

async function watch(name, service) {
  let failures = 0
  while (!closing) {
    try {
      await service.step()
      failures = 0
    } catch {
      if (++failures === 1) console.error(`${name} is waiting for a verified response.`)
      // A phone can remain offline for days without interrupting the weekly worker.
    }
    await wait(failures ? 12000 : 4000)
  }
}
async function main() {
  const root = process.env.Q
  assert(root === '/pilot' && process.env.QUORATE_ENABLE_TESTNET === '1' && !process.env.QUORATE_STANDING_NODE)
  const { hostname, bind } = json(`${root}/network.json`)
  assert(/^quorate-pilot(?:-[0-9]+)?\.[a-z0-9-]+\.ts\.net$/.test(hostname))
  const origin = port => `https://${hostname}:${port}`
  const tls = { bind, certificate: `${root}/tls.crt`, key: `${root}/tls.key`, webPort: 5298 }
  const settings = { root, tls, origin, worker, child }
  const judge = `${root}/judge/https.json`
  if (existsSync(judge)) {
    const { profile, webPort } = json(judge)
    assert(profile === `${root}/judge/profile.json` && webPort === tls.webPort && readProfile(profile).judge)
    worker(profile)
    await startDesk(judge)
  }
  const managed = await weekly(settings)
  const device = await personal(settings)
  await startOwner({ ...tls, origin: origin(8742), code: read(`${root}/owner-code.txt`) }, {
    async status() {
      const info = await device.status()
      try { return { ...info, ...await managed.status() } }
      catch { return { ...info, weeklyStatus: 'Weekly receipts unavailable. Refresh before continuing.' } }
    },
    team: managed.team,
    activate: managed.activate,
  })
  console.log('Private owner console listening.')
  await Promise.all([watch('Device', device), watch('Weekly practice', managed)])
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop(0))
main().catch(error => {
  const line = String(error.stack).split('\n').find(s => /^ +at .+\/scripts\/pilot\/.+mjs:\d+/.test(s))
  console.error('Private controller stopped.', error.name, line?.match(/[a-z-]+\.mjs:\d+/)?.[0] ?? '')
  stop(1)
})
