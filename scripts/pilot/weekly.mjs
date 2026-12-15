import assert from 'node:assert/strict'
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { digest, readProfile } from '../../apps/web/server/payments/config.ts'
import { prepare, register } from '../../apps/web/server/payments/standing-setup.ts'
import { validApprovalKey } from '../../apps/web/server/payments/mandate-signature.ts'
import { connect, operating } from '../../apps/web/server/payments/store.ts'
import { startPhone } from '../../apps/web/server/phone/index.ts'
import { weeklyPractice, weeklySummary, runTeam } from '../../apps/web/server/pilot/weekly.ts'
import { create, json, pinned, read, secret } from './files.mjs'

export async function weekly({ root, origin, tls, worker }) {
  const base = `${root}/weekly-mobile`
  const dir = `${base}/owner`
  const active = `${dir}/enrolled`
  const preview = `${dir}/registration.json`
  const profile = `${active}/profile.json`
  const weeklyCode = read(`${base}/weekly-code.txt`)
  const url = origin(8746)
  const home = `${url}/dashboard/testnet`
  if (!existsSync(dir)) {
    const tmp = `${dir}.${secret()}`
    await prepare(`${base}/channels.json`, tmp, 'P02', url)
    renameSync(tmp, dir)
  }
  const initial = readProfile(preview)
  assert(initial.standing.actor === 'P02' && initial.standing.origin === url && !initial.standing.approvalKey &&
    initial.inventory?.practice && initial.slot.venue === 'Weekly practice' && digest(weeklyCode) === initial.codes.P02)

  function page(file, name) {
    return startPhone(pinned(`${dir}/${name}-https.json`, { ...tls, profiles: [file] }))
  }
  let server, p, db, id
  async function start() {
    const next = readProfile(profile)
    assert(next.pool === initial.pool && next.standing.approvalKey && next.inventory?.practice)
    if (server) await server.stop()
    server = await page(profile, 'active')
    worker(profile, `${active}/private-node.json`)
    db = connect(next.database)
    p = next
  }
  if (existsSync(active)) await start()
  else server = await page(preview, 'register')

  return {
    async activate(publicKey) {
      assert(!p && !existsSync(active) && validApprovalKey(publicKey))
      // Pin all three files together. A failed validation cannot half-enrol a player.
      const tmp = `${active}.${secret()}`
      mkdirSync(tmp, { mode: 0o700 })
      const raw = json(preview)
      const now = Math.floor(Date.now() / 60000) * 60000
      const time = minutes => new Date(now + minutes * 60000).toISOString()
      raw.slot.deadline = time(85)
      raw.slot.startsAt = time(115)
      raw.inventory.endsAt = time(175)
      create(`${tmp}/registration.json`, raw)
      create(`${tmp}/agent-registration.json`, json(`${dir}/agent-registration.json`))
      writeFileSync(`${tmp}/public-key`, publicKey, { flag: 'wx', mode: 0o600 })
      register(tmp, `${tmp}/public-key`)
      assert(readProfile(`${tmp}/profile.json`).pool === initial.pool)
      renameSync(tmp, active)
      try {
        await start()
      } catch (error) {
        // Registration is durable. Relaunch using the committed directory.
        process.kill(process.pid, 'SIGTERM')
        throw error
      }
    },
    async step() {
      if (p && !id && await operating(db, p.pool)) id = await weeklyPractice(db, p)
    },
    async status() {
      const common = { weeklyCode, weekly: home, canActivate: !p && !existsSync(active) }
      if (id) return { ...common, weekly: `${home}/${id}`, ...await weeklySummary(db, p, id) }
      if (p) return { ...common, weeklyStatus: 'Registration complete. Waiting for the payment worker.' }
      return common
    },
    async team(mode) {
      assert(p && id)
      await runTeam(db, p, id, mode)
    },
  }
}
