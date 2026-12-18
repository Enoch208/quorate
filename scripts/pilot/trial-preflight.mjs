// Point-in-time check for the ten-person venue trial. No workers, migrations,
// wallet approvals or transfers. Keep profile data and RPC errors out of output.
import { isDeepStrictEqual } from 'node:util'
import { capacity, inspect } from '../../apps/web/server/fiber/channel.ts'
import { endpoint } from '../../apps/web/server/fiber/rpc.ts'
import { validId } from '../../apps/web/server/payments/booking.ts'
import { digest, players, readProfile } from '../../apps/web/server/payments/config.ts'
import { terminal } from '../../apps/web/server/payments/engine-model.ts'
import { decode } from '../../apps/web/server/payments/journal.ts'
import { lookupOffer } from '../../apps/web/server/payments/offers.ts'
import { finished } from '../../apps/web/server/payments/practice.ts'
import { certified } from '../../apps/web/server/payments/probe.ts'
import { venueReport } from '../../apps/web/server/payments/report.ts'
import { connect, slotKey } from '../../apps/web/server/payments/store.ts'
import { inspectVenueGame } from '../../apps/web/server/payments/venue-status.ts'
import { weeklyRevisions } from '../../apps/web/server/payments/weekly.ts'
import { playerInviteCode, teamPlayers, teamProfile } from '../../apps/web/server/phone/team.ts'
import { display, football, paidGame } from '../../packages/domain/booking.ts'

function requireMatch(ok) {
  if (!ok) throw new Error('Check the private pilot configuration and original records.')
}

export function trialProfiles(env) {
  requireMatch(env.QUORATE_FIBER_CONFIG && env.QUORATE_PRACTICE_CONFIG)
  const venue = readProfile(env.QUORATE_FIBER_CONFIG)
  const practice = readProfile(env.QUORATE_PRACTICE_CONFIG)
  const judge = env.QUORATE_JUDGE_CONFIG ? readProfile(env.QUORATE_JUDGE_CONFIG) : null
  requireMatch(teamProfile(venue) && practice.device && practice.inventory?.practice && practice.practiceDigest &&
    venue.pool !== practice.pool && venue.database === practice.database &&
    venue.walletOrigin === practice.walletOrigin && venue.phoneOrigin === practice.phoneOrigin &&
    venue.codes.P10 === practice.codes.P10 && isDeepStrictEqual(venue.nodes, practice.nodes))
  if (judge) requireMatch(judge.judge && judge.database === venue.database &&
    ['V', ...teamPlayers].every(actor => isDeepStrictEqual(venue.nodes[actor], judge.nodes[actor])))
  const urls = Object.values(venue.nodes).map(node => new URL(node.url))
  requireMatch(urls.every(url => ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) &&
    new Set(urls.map(url => url.port)).size === urls.length)
  return { venue, practice, judge }
}

// Check both peers once. A channel can still say ChannelReady after a peer leaves.
async function seat(sender, receiver, peers, venueMinimum) {
  if (!peers.has(sender.key)) return { issue: 'disconnected' }
  let pair, minimum
  try {
    minimum = [await sender.verify(), venueMinimum]
    pair = await inspect({ sender, receiver, venuePays: false })
  } catch {
    return { issue: 'check-node-and-channel' }
  }
  const { from, to, snapshot } = pair
  if (from.pending.length || to.pending.length) return { issue: 'pending-transfer', snapshot }
  try {
    // Cover the largest permitted limit and the smallest incremental hold.
    capacity(pair, football.at(-1).share, minimum)
    capacity(pair, football[1].share - football[0].share, minimum)
  } catch {
    return { issue: 'check-limits-and-outbound', snapshot }
  }
  try {
    // Match the worker's reverse-capacity check before collection. A subsequent
    // collection adds the paid principal to the venue side of this same channel.
    capacity({ from: to, to: from }, paidGame.credit, minimum)
  } catch {
    return { issue: 'check-return-capacity', snapshot }
  }
  return { snapshot }
}

async function channels(p) {
  const receiver = endpoint(p.nodes.V)
  let minimum, connected
  try {
    minimum = await receiver.verify()
    const { peers } = await receiver.rpc('list_peers')
    connected = new Set(peers.map(peer => peer.pubkey))
  } catch {
    // A venue outage must not hide amounts still due in the database.
    return { report: {
      managedReady: 0, managedIssues: ['venue-unavailable'], browserWallet: 'venue-unavailable', distinctChannels: false,
    } }
  }
  const seats = await Promise.all(players.map(actor => seat(endpoint(p.nodes[actor]), receiver, connected, minimum)))
  const snapshots = seats.flatMap(s => s.snapshot ? [s.snapshot] : [])
  const distinct = ['channelId', 'outpoint'].every(key => new Set(snapshots.map(s => s[key])).size === snapshots.length)
  const managed = seats.slice(0, teamPlayers.length)
  return {
    first: seats[0].snapshot,
    report: {
      managedReady: managed.filter(s => !s.issue).length,
      managedIssues: managed.map(s => s.issue).filter(Boolean),
      browserWallet: seats.at(-1).issue ?? 'ready',
      distinctChannels: distinct && snapshots.length === players.length,
    },
  }
}

export function outstanding(games) {
  let refundsDue = 0
  let amount = 0n
  let pendingHolds = 0
  for (const game of games) {
    for (const leg of game.engine.legs) {
      if (leg.kind === 'hold') {
        if (!terminal(leg)) pendingHolds++
      } else if (leg.status !== 'paid') {
        refundsDue++
        amount += leg.amount
      }
    }
  }
  return { refundsDue, dueTestCKB: display(amount), pendingHolds }
}

function active(game, now) {
  // For closed games, pending holds and refunds have their own blockers.
  if (['cancelled', 'rejected', 'unfilled'].includes(game.engine.state)) return false
  return !finished(game, now)
}

// Compare all unpaid obligations on the shared channels, including practice
// returns while a phone is offline. Other wallet groups use different pools.
async function snapshot(tx, { venue, practice, judge }, first) {
  const [clock] = await tx`SELECT now() AS instant, EXISTS(SELECT FROM q_workers WHERE pool=${venue.pool}
    AND ready AND heartbeat > now() - interval '45 seconds' AND heartbeat <= now()) AS ready`
  const now = clock.instant.getTime()
  const clockAligned = Math.abs(Date.now() - now) < 5000
  const current = await lookupOffer(tx, venue)
  const target = current && slotKey({ ...venue, slot: current.slot, inventory: current.slot.inventory })
  const profiles = [venue, practice, judge].filter(Boolean)
  const pools = profiles.map(p => p.pool)
  const rows = await tx`SELECT g.id, g.pool, g.slot, g.data, j.changes::jsonb->>'offer' AS offer
    FROM q_games g LEFT JOIN q_journal j ON g.id=j.game AND j.revision=0 AND j.command='create'
    WHERE g.pool IN ${tx(pools)}`
  const games = { venue: [], practice: [], judge: [] }
  let step = current ? 'awaiting-captain' : 'no-offer'
  let codes = false
  let activeElsewhere = false
  for (const row of rows) {
    const g = decode(row.data)
    requireMatch(validId(g.id) && g.id === row.id && row.pool === g.pool)
    if (row.pool !== venue.pool) {
      const isJudge = row.pool === judge?.pool
      games[isJudge ? 'judge' : 'practice'].push(g)
      if (active(g, now) && (isJudge || g.engine.players.length || g.engine.state !== 'open')) activeElsewhere = true
      continue
    }
    games.venue.push(g)
    requireMatch(row.slot === slotKey({ ...venue, slot: g.slot, inventory: g.slot.inventory }))
    const status = await inspectVenueGame(tx, venue, g, now)
    if (row.slot !== target || row.offer !== current?.id) {
      if (row.slot === target) step = 'unavailable'
      if (active(g, now)) activeElsewhere = true
      continue
    }
    step = status
    if (status === 'joining-open') {
      if (g.engine.players.length || g.engine.legs.length || g.engine.expired || g.engine.combine || g.standing)
        step = 'trial-already-started'
      const digests = teamPlayers.map(actor => digest(playerInviteCode(venue, g.id, actor)))
      codes = new Set([...digests, ...Object.values(venue.codes)]).size === digests.length + Object.keys(venue.codes).length
    }
  }
  const probe = first ? await certified(tx, venue, { snapshot: async () => first }) : null
  // A closed game can have zero pending legs even if its final payment was
  // never posted. Use the same receipt reconciliation as the venue desk.
  let recordsMatch = true
  for (const profile of profiles) {
    if ((await venueReport(tx, profile, 'V', null))?.incomplete !== false) recordsMatch = false
  }
  // Managed single-game codes cannot acknowledge a previous owner's weekly
  // schedule, even after revocation. The separate browser wallet can review it.
  const weekly = await weeklyRevisions(tx, venue.pool)
  return {
    workerReady: clock.ready,
    clockAligned,
    probe,
    recordsMatch,
    managedSchedules: teamPlayers.filter(actor => weekly.has(actor)).length,
    calendar: step,
    distinctGameCodes: codes,
    activeElsewhere,
    outstanding: {
      venue: outstanding(games.venue),
      practice: outstanding(games.practice),
      judge: judge ? outstanding(games.judge) : null,
    },
  }
}

export async function trialPreflight(db, profiles) {
  const { report, first } = await channels(profiles.venue)
  const state = await db.begin('isolation level repeatable read read only', tx => snapshot(tx, profiles, first))
  const blockers = []
  if (!state.workerReady) blockers.push('worker')
  if (!state.clockAligned) blockers.push('clock')
  if (!state.probe) blockers.push('channel-probe')
  if (!state.recordsMatch) blockers.push('payment-records')
  if (state.managedSchedules) blockers.push('managed-seat-has-weekly-schedule')
  if (!report.distinctChannels || report.managedIssues.length || report.browserWallet !== 'ready') blockers.push('channels')
  const infrastructureReady = !blockers.length
  if (state.activeElsewhere) blockers.push('other-game-active')
  const totals = Object.values(state.outstanding).filter(Boolean)
  if (totals.some(record => record.refundsDue)) blockers.push('outstanding-returns')
  if (totals.some(record => record.pendingHolds)) blockers.push('pending-holds')
  if (state.calendar !== 'joining-open') blockers.push('venue-slot')
  else if (!state.distinctGameCodes) blockers.push('player-codes')
  return {
    readyForInvitations: !blockers.length, infrastructureReady, blockers, channels: report, ...state,
    manualChecks: ['calendar-entry', 'private-phone-access', 'one-person-per-seat'],
  }
}

async function main() {
  requireMatch(process.argv.length === 2)
  const profiles = trialProfiles(process.env)
  const db = connect(profiles.venue.database)
  try {
    const result = await trialPreflight(db, profiles)
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
    if (!result.readyForInvitations) process.exitCode = 1
  } finally {
    await db.end()
  }
}

if (import.meta.main) main().catch(() => {
  process.stderr.write('Trial check incomplete. Verify the private profiles, database, venue node and original records.\n')
  process.exitCode = 1
})
