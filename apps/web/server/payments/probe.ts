import { setTimeout as wait } from 'node:timers/promises'
import { display, football, paidGame, pitch } from '@quorate/domain'
import { createFiber, testnetChain } from '../fiber/index.ts'
import { createGame } from './booking.ts'
import { digest, type Profile } from './config.ts'
import { add } from './engine-model.ts'
import { decode, encode, grant, type RecordGame } from './journal.ts'
import type { DB } from './store.ts'
import { dispatch, finish, reserve } from './work.ts'

type Port = ReturnType<typeof createFiber>
type Snapshot = Awaited<ReturnType<Port['snapshot']>>
type Probe = {
  game: RecordGame
  snapshots: Snapshot[]
  history: { hash: string; at: number; sender: string; receiver: string }[]
}
const channelKey = (venue: string, peer: string) => digest(encode(['v0.11.0-rc2', venue, peer]))
export const probeKey = (p: Profile) => channelKey(p.nodes.V.key, p.nodes.P01.key)

function verify(snapshots: Snapshot[], expected: bigint) {
  const a = snapshots[0]
  const b = snapshots.at(-1)
  if (
    !b ||
    a.channelId !== b.channelId ||
    a.outpoint !== b.outpoint ||
    b.sender.local !== b.receiver.remote ||
    b.receiver.local !== b.sender.remote ||
    a.sender.local - b.sender.local !== expected ||
    b.receiver.local - a.receiver.local !== expected ||
    b.receiver.offered ||
    b.receiver.received ||
    b.sender.offered ||
    b.sender.received
  ) {
    throw new Error('The channel balances do not reconcile. Inspect the original hashes.')
  }
}

export async function certified(db: DB, p: Profile, port: Port) {
  // The venue's two-way payment proof belongs to its original probe channel.
  // Browser channels have their own admission checks and never inherit its keys.
  const reference = p.independent ? p.verificationPeer : undefined
  if (p.independent && !reference) return false
  const key = reference ? channelKey(p.nodes.V.key, reference.key) : probeKey(p)
  const [row] = await db`SELECT data FROM q_probes WHERE pool=${key} AND passed=true`
  if (!row) return false
  const data = JSON.parse(row.data)
  const last = data.snapshots.at(-1)
  const reader = reference ? createFiber({ V: p.nodes.V, P01: reference }, testnetChain, true) : port
  const snapshot = await reader.snapshot('P01', 'V')
  return last.channelId === snapshot.channelId && last.outpoint === snapshot.outpoint
}

export async function probe(db: DB, p: Profile, port: Port) {
  if (p.independent) throw new Error('Use the separate venue verification channel for a payment probe.')
  const key = probeKey(p)
  const sql = await db.reserve()
  let locked = false
  try {
    const [lock] = await sql`SELECT pg_try_advisory_lock(188272902) AS acquired`
    if (!lock.acquired) throw new Error('Another probe is in progress.')
    locked = true
    const [saved] = await sql`SELECT data,passed FROM q_probes WHERE pool=${key}`
    if (saved?.passed) {
      if (!(await certified(db, p, port)))
        throw new Error('The tested channel changed. A fresh verification is required.')
      return
    }
    let run: Probe
    if (saved) {
      run = decode(saved.data) as unknown as Probe
      if (run.game.pool !== p.pool) throw new Error('Resume with the original probe configuration.')
    } else {
      // A channel probe never requests inventory or publishes a fixture.
      const now = Date.now()
      const game = createGame({
        ...p, inventory: undefined,
        slot: {
          venue: 'Channel verification', total: display(pitch),
          deadline: new Date(now + 3_600_000).toISOString(), startsAt: new Date(now + 7_200_000).toISOString(),
        },
      }, 'P01')
      game.engine.state = 'booked'
      const baseline = await port.snapshot('P01', 'V')
      verify([baseline], 0n)
      run = { game, snapshots: [baseline], history: [] }
      await sql`INSERT INTO q_probes(pool,data) VALUES(${key},${encode(run)})`
    }
    const save = async () => {
      await sql`UPDATE q_probes SET data=${encode(run)} WHERE pool=${key}`
    }
    const { game, snapshots, history } = run
    const share = football[0].share
    const expected = [0n, share, share - paidGame.credit]
    const until = Date.now() + 180000
    while (snapshots.length < 4) {
      if (Date.now() > until)
        throw new Error('Probe timed out. Resume the original run to reconcile outstanding transfers.')
      const i = snapshots.length - 1
      const legs = game.engine.legs
      if (legs.length === i) {
        add(game.engine, 'P01', i === 2 ? 'refund' : 'hold', i === 2 ? paidGame.credit : share)
        legs[i].allocated = true
        legs[i].decision = 'hold'
        grant(p, game, legs[i])
      }
      const leg = legs[i]
      if (leg.status === 'held' && leg.decision === 'hold') {
        leg.decision = i === 0 ? 'cancel' : 'settle'
      }
      if (leg.status === 'paid' || leg.status === 'released') {
        const a = game.attempts[i]
        if (
          leg.status !== (i === 0 ? 'released' : 'paid') ||
          !history.some(h => h.hash === a.hash && h.sender === 'Inflight' && h.receiver === 'Received') ||
          a.evidence?.sender !== (i === 0 ? 'Failed' : 'Success') ||
          a.evidence.receiver !== (i === 0 ? 'Cancelled' : 'Paid')
        )
          throw new Error('Unexpected probe result.')
        snapshots.push(await port.snapshot('P01', 'V'))
        verify(snapshots, expected[i])
        await save()
        continue
      }
      const job = reserve(game, p.slot?.exactEight ? { ...p, slot: null, inventory: undefined } : p, Date.now())
      if (!job) {
        await wait(500)
        continue
      }
      await save()
      const result = await dispatch(port, p, job)
      if (result.evidence) {
        const { sender, receiver } = result.evidence
        history.push({ hash: job.a.hash, at: Date.now(), sender, receiver })
      }
      finish(game, job, result, Date.now())
      await save()
    }
    await sql`UPDATE q_probes SET passed=true WHERE pool=${key}`
  } finally {
    if (locked) await sql`SELECT pg_advisory_unlock(188272902)`
    sql.release()
  }
}
