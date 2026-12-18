import { setTimeout as wait } from 'node:timers/promises'
import { football, paidGame } from '@quorate/domain'
import { createFiber, testnetChain } from '../fiber/index.ts'
import { channelPlayers, readProfile } from './config.ts'
import { workerNodes } from './standing-config.ts'
import { certified, probe } from './probe.ts'
import { connect, migrate, tick } from './store.ts'

async function main() {
  if (process.env.QUORATE_ENABLE_TESTNET !== '1') throw new Error('Live Fiber payments are switched off.')
  const mode = process.argv[2]
  if (!['check', 'probe', 'worker'].includes(mode)) throw new Error('Choose check, probe or worker.')
  const p = readProfile(undefined, mode === 'probe')
  const players = channelPlayers(p)
  const db = connect(p.database)
  const port = createFiber(workerNodes(p), testnetChain, p.independent)
  async function capacity(id: string) {
    await port.ready(id, 'V', football[2].share)
    await port.ready('V', id, p.independent ? football[2].share : paidGame.credit)
  }
  try {
    await migrate(db)
    if (mode === 'probe') {
      if (process.argv[3] !== '--approve-7.20-and-1.80')
        throw new Error('The two-way payment probe requires explicit approval.')
      await probe(db, p, port)
      process.stdout.write('Verified cancellation, settlement and reverse transfer for this channel.\n')
      return
    }
    if (mode === 'check') {
      for (const player of players) await capacity(player)
      process.stdout.write(`Verified capacity in both directions on ${players.length} test channels.\n`)
      if (!(await certified(db, p, port))) throw new Error('No successful payment probe for the venue verification channel.')
      return
    }
    let closing = false
    process.on('SIGINT', () => {
      closing = true
    })
    process.on('SIGTERM', () => {
      closing = true
    })
    let checked = 0
    let admitted = false
    while (!closing) {
      if (Date.now() - checked > 15000) {
        let ready = false
        try {
          ready = await certified(db, p, port)
          if (ready && !admitted) {
            const [slot] = await db`SELECT id FROM q_games WHERE pool=${p.pool} LIMIT 1`
            // A published slot proves admission under this exact set of device
            // identities. After restart one sleeping phone must not block the
            // other nine from reconnecting and claiming their refunds.
            if (p.independent) {
              if (!slot) await Promise.all(players.map(capacity))
            } else {
              for (const id of players) {
                if (slot) await port.snapshot(id, 'V')
                else await capacity(id)
              }
            }
            admitted = true
          }
        } catch {
          ready = false
        }
        await db`INSERT INTO q_workers(pool,heartbeat,ready) VALUES(${p.pool},now(),${ready})
          ON CONFLICT(pool) DO UPDATE SET heartbeat=now(),ready=excluded.ready`
        if (!ready) process.stderr.write('Channel checks or payment proof unavailable. New payments paused.\n')
        checked = Date.now()
      }
      let busy = false
      for (const { id } of await db`SELECT id FROM q_games WHERE pool=${p.pool} ORDER BY changed ASC`) {
        if (await tick(db, p, port, id)) busy = true
      }
      if (!busy) await wait(800)
    }
    await db`DELETE FROM q_workers WHERE pool=${p.pool}`
  } finally {
    await db.end()
  }
}

main().catch(err => {
  process.stderr.write(
    `${err instanceof Error && err.constructor === Error ? err.message : 'Testnet operation unavailable. Check configuration and node connectivity.'}\n`,
  )
  process.exitCode = 1
})
