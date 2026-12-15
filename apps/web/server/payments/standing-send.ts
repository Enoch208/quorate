import { createHmac } from 'node:crypto'
import { football } from '@quorate/domain'
import { money } from '../../lib/weekly.ts'
import { check, testnetChain } from '../fiber/rpc.ts'
import { digest, type Profile } from './config.ts'
import { canCollectInventory } from './inventory.ts'
import { decode, encode, latest, type RecordGame } from './journal.ts'
import type { FiberPort } from './port.ts'
import { currentApproval, online, permitted } from './standing.ts'
import { decision, type Tx } from './standing-log.ts'
import type { DB } from './store.ts'
import { snapshots } from './weekly.ts'
import { dispatch, type Job } from './work.ts'

function payload(p: Profile, g: RecordGame, job: Job, version: number) {
  const entry = g.standing
  const { a, leg } = job
  check(entry && p.standing?.actor === entry.actor && a.address && a.checked, 'STANDING_REQUIRED')
  return encode({
    schema: 'quorate.trigger.v1', pool: g.pool, game: g.id, version, occurrence: entry.date, revision: entry.revision,
    mandate: entry.digest, actor: entry.actor, wallet: p.nodes[entry.actor].key, payee: p.nodes.V.key,
    chain: testnetChain, asset: 'native-ckb', fee: '0', slot: g.slot, fence: g.inventory?.fence, owner: g.owner,
    roster: digest(encode(g.engine.players)), amount: String(leg.amount), limit: String(money(entry.limit)),
    hashes: g.engine.legs.filter(l => l.player === entry.actor && l.kind === 'hold').map(l => latest(g, l)?.hash),
    leg: leg.id, hash: a.hash, invoice: digest(a.address), lease: job.token,
    expires: Math.min(a.checked + 15_000, Date.parse(g.slot.deadline)),
  })
}

const signature = (p: Profile, input: string) => createHmac('sha256', p.key).update(input).digest('hex')

export function verifyRecordedTrigger(p: Profile, input: string, tag: string) {
  return signature(p, input) === tag
}

export function managed(p: Profile, job: Job) {
  return job.op === 'send' && job.leg.kind === 'hold' && job.leg.player === p.standing?.actor
}

export async function recordTrigger(tx: Tx, p: Profile, g: RecordGame, job: Job) {
  const input = payload(p, g, job, g.version + 1)
  await tx`INSERT INTO q_standing_dispatches(hash,game,leg,payload,signature)
    VALUES(${job.a.hash},${g.id},${job.leg.id},${input},${signature(p, input)})`
}

function verifySlices(g: RecordGame, job: Job) {
  const entry = g.standing
  const player = g.engine.players.find(item => item.id === entry?.actor)
  check(entry && player?.active && player.limit === money(entry.limit) && job.leg.player === entry.actor)
  const steps = football.filter(r => r.share <= player.limit)
  check(steps.length && steps.at(-1)?.share === player.limit && steps.length === player.holds.length)
  const slice = player.holds.indexOf(job.leg.id)
  check(slice >= 0)
  for (const [index, rate] of steps.entries()) {
    const leg = g.engine.legs.find(l => l.id === player.holds[index])
    check(leg?.kind === 'hold' && leg.player === entry.actor && leg.decision === 'hold' &&
      leg.amount === rate.share - (steps[index - 1]?.share ?? 0n) && !leg.replacement)
    if (index < slice) check(leg.status === 'held' && leg.verified)
    if (index === slice) check(encode(leg) === encode(job.leg) && encode(latest(g, leg)) === encode(job.a))
    if (index > slice) check(!latest(g, leg)?.sent)
  }
}

async function validate(tx: Tx, p: Profile, id: string, job: Job) {
  const [row] = await tx`SELECT data FROM q_games WHERE pool=${p.pool} AND id=${id} FOR UPDATE`
  check(row)
  const g = decode(row.data)
  const entry = g.standing
  const rule = await currentApproval(tx, p, g)
  check(rule && entry && g.id === id && managed(p, job) && g.lease?.token === job.token &&
    g.engine.state === 'open' && !g.engine.batch && !g.engine.reduced && g.inventory?.status === 'leased' &&
    canCollectInventory(g, Date.now()) && job.a.stage === 'sent' && job.a.sent)
  const [venue] = await tx`SELECT game FROM q_venue_slots WHERE game=${g.id} AND status='leased'
    AND fence=${g.inventory.fence ?? ''} AND price=${g.slot.total} AND calendar_reference=${g.inventory.calendarReference ?? ''}
    AND expires_at>clock_timestamp() + interval '60 seconds' FOR SHARE`
  check(venue)
  verifySlices(g, job)
  const input = payload(p, g, job, g.version)
  const [trigger] = await tx`SELECT d.signature FROM q_standing_dispatches d
    JOIN q_standing_occurrences o ON o.game=d.game
    WHERE d.game=${id} AND d.leg=${job.leg.id} AND d.hash=${job.a.hash} AND d.payload=${input}
      AND o.digest=${entry.digest} AND o.day=${entry.date} AND o.revision=${entry.revision}
      AND o.pool=${p.pool} AND o.actor=${entry.actor} AND o.amount=${String(money(entry.limit))}`
  check(trigger && verifyRecordedTrigger(p, input, trigger.signature))
  const others = (await snapshots(tx, p.pool)).filter(item => item.id !== g.id)
  check(permitted(rule, g, entry.actor, others, entry.limit))
  const expires = JSON.parse(input).expires
  return async () => {
    check(await online(tx, g.pool) && Date.now() < expires && Date.now() < (g.lease?.until ?? 0) &&
      canCollectInventory(g, Date.now()), 'STANDING_EXPIRED')
    const rows = await tx`UPDATE q_standing_dispatches SET dispatched_at=clock_timestamp()
      WHERE hash=${job.a.hash} AND dispatched_at IS NULL AND clock_timestamp()<${new Date(expires)} RETURNING hash`
    check(rows.length === 1, 'STANDING_REPLAY')
  }
}

export async function sendStanding(db: DB, p: Profile, id: string, port: FiberPort, job: Job) {
  let attempted = false
  try {
    return await db.begin(async tx => {
      const guard = await validate(tx, p, id, job)
      const result = await dispatch(port, p, job, async () => {
        await guard()
        attempted = true
      })
      return !attempted && result.failure ? { ...result, denied: true } : result
    })
  } catch {
    return { failure: 'STANDING_UNAVAILABLE', denied: !attempted }
  }
}

export async function recordDenial(tx: Tx, g: RecordGame) {
  if (g.standing) await decision(tx, g, g.standing, 'Payment stopped before dispatch. Check your approval, wallet and venue.')
}
