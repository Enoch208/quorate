import { join } from 'node:path'
import { display } from '@quorate/domain'
import { createFiber, testnetChain } from '../fiber/index.ts'
import { check } from '../fiber/rpc.ts'
import { money } from '../../lib/weekly.ts'
import { verifyMandate } from '../payments/mandate-signature.ts'
import { standingAgent, workerNodes } from '../payments/standing-config.ts'
import { verifyRecordedTrigger } from '../payments/standing-send.ts'
import { match } from '../payments/weekly-model.ts'
import { channelPlayers, digest, players, readProfile } from '../payments/config.ts'
import { check as authorised, latest, transfer } from '../payments/journal.ts'
import { connect, load } from '../payments/store.ts'
import { deviceDecisions } from './decisions.ts'

// Check both wallets for every original hash, even when postings balance.
async function main() {
  check(process.env.QUORATE_ENABLE_TESTNET === '1')
  const p = readProfile()
  const args = process.argv.slice(2)
  const commitments = args[0] === '--commitments'
  if (commitments) args.shift()
  const managed = args.length === 1 && args[0] === '--managed'
  const independent = args.length === 2 && args[0] === '--independent' && Boolean(args[1])
  check(independent === Boolean(p.independent) &&
    (independent || managed || !args.length || (args.length === 2 && args[0] === '--device-file' && args[1])))
  check(managed ? !p.device && !p.walletOrigin && !p.practiceDigest : p.device === true)
  const agent = p.standing && standingAgent(p, p.standing.actor)
  const db = connect(p.database)
  const port = createFiber(workerNodes(p), testnetChain, independent)
  const games = []
  const hashes = new Set<string>()
  const devices = new Map<string, ReturnType<typeof deviceDecisions>>()
  try {
    if (independent) {
      for (const actor of players) devices.set(actor, deviceDecisions(join(args[1], `${actor}.json`), p, actor))
    } else if (args[1]) devices.set('P10', deviceDecisions(args[1], p))
    for (const game of await load(db, p)) {
      const observed: string[] = []
      const payers = new Set<string>()
      if (commitments) check(['booked', 'unfilled', 'cancelled', 'rejected'].includes(game.engine.state))
      const payments = await db`SELECT hash,payer,recipient,principal,leg FROM q_payments WHERE game=${game.id}`
      const ledger = new Map(payments.map(row => [row.hash, row]))
      const net = new Map<string, bigint>()
      let received = 0n
      let returned = 0n
      let unused = 0n
      let refused = 0
      let inactive = 0
      check(game.engine.legs.every(leg => leg.status === 'paid' || leg.status === 'released'))
      if (!game.attempts.length) {
        check(agent && game.engine.state === 'unfilled' && !game.engine.legs.length && !ledger.size && !game.standing)
        const [notice] = await db`SELECT r.data,h.day FROM q_standing_history h JOIN q_weekly_rules r
          ON r.pool=${p.pool} AND r.actor=h.actor AND r.revision=h.revision
          WHERE h.game=${game.id} AND h.actor=${agent.actor} ORDER BY h.revision DESC LIMIT 1`
        check(notice)
        const rule = JSON.parse(notice.data)
        check(verifyMandate(agent, rule) && match(rule, game) === notice.day && rule.skipped.includes(notice.day))
      }
      let automatic = 0
      let authorisedTotal = 0n
      const entry = game.standing
      if (entry) {
        check(agent && agent.actor === entry.actor)
        const [version] = await db`SELECT data FROM q_weekly_rules
          WHERE pool=${p.pool} AND actor=${entry.actor} AND revision=${entry.revision}`
        check(version)
        const rule = JSON.parse(version.data)
        check(verifyMandate(agent, rule) && rule.mandate.digest === entry.digest &&
          rule.status === 'active' && match(rule, game) === entry.date && !rule.skipped.includes(entry.date) &&
          rule.payee === p.nodes.V.key && money(entry.limit) <= money(rule.limit))
      }
      for (const attempt of game.attempts) {
        const leg = game.engine.legs.find(l => l.id === attempt.leg)
        check(leg && !hashes.has(attempt.hash))
        authorised(p, game, leg, attempt)
        hashes.add(attempt.hash)
        const t = transfer(leg, attempt)
        if (agent && t.from === agent.actor && attempt.sent) {
          check(entry && attempt.address && leg.kind === 'hold')
          const [row] = await db`SELECT payload,signature FROM q_standing_dispatches WHERE hash=${t.hash}
            AND game=${game.id} AND leg=${leg.id} AND dispatched_at IS NOT NULL`
          check(row && verifyRecordedTrigger(p, row.payload, row.signature))
          const input = JSON.parse(row.payload)
          check(input.mandate === entry.digest && input.pool === p.pool && input.wallet === agent.wallet &&
            input.payee === p.nodes.V.key && input.hash === t.hash && input.leg === leg.id && input.game === game.id &&
            input.amount === String(t.amount) && input.invoice === digest(attempt.address) && input.fee === '0')
          authorisedTotal += t.amount
          check(authorisedTotal <= money(entry.limit))
          automatic++
        }
        const ev = await port.observe(t)
        const saved = attempt.evidence
        check(attempt.stage === 'done' && saved && saved.sender === ev.sender && saved.receiver === ev.receiver &&
          ev.fee === 0n && ev.fee === saved.fee)
        const row = ledger.get(t.hash)
        if (ev.status === 'paid') {
          check(attempt === latest(game, leg) && leg.status === 'paid' && row?.payer === t.from && row.recipient === t.to && row.leg === leg.id &&
            BigInt(row.principal) === t.amount && (!p.device || t.from === 'V' || (!independent && t.from !== 'P10') || attempt.approval?.status === 'approved'))
          ledger.delete(t.hash)
          net.set(t.from, (net.get(t.from) ?? 0n) - t.amount)
          net.set(t.to, (net.get(t.to) ?? 0n) + t.amount)
          if (t.to === 'V') {
            received += t.amount
            payers.add(t.from)
          } else returned += t.amount
        } else {
          check(!row && (attempt !== latest(game, leg) || leg.status === 'released'))
          if (ev.status === 'released') {
            check(saved.status === 'released')
            if (leg.kind === 'hold' && leg.verified) unused += t.amount
          } else {
            check(ev.inactive && ev.sender === 'Missing' && (ev.receiver === 'Cancelled' || ev.receiver === 'Expired'))
            check(!attempt.sent || (attempt.unobserved && saved.inactive))
            if (attempt.approval?.status === 'refused') refused++
            else inactive++
          }
        }
        const proof = devices.get(t.from === 'V' ? t.to : t.from)
        check(!independent || proof)
        proof?.verify(game.id, attempt, t, ev)
        if (commitments) observed.push(digest(JSON.stringify([
          t.hash, t.from, t.to, String(t.amount), leg.kind, String(ev.fee), ev.status, ev.sender, ev.receiver,
        ])))
      }
      check(!ledger.size && game.engine.legs.every(l => game.attempts.some(a => a.leg === l.id)))
      const postings = await db`SELECT account,sum(amount) AS total FROM q_postings WHERE game=${game.id} GROUP BY account`
      check(postings.length === net.size && postings.every(row => net.get(row.account) === BigInt(row.total)))
      if (game.engine.state === 'cancelled' || game.engine.state === 'unfilled') {
        check([...net.values()].every(value => value === 0n))
      }
      if (commitments) {
        const [current] = await load(db, p, game.id)
        check(current?.version === game.version)
      }
      games.push({ run: digest(game.id).slice(0, 12), state: game.engine.state, practice: game.inventory?.practice,
        ...(commitments && { commitment: digest(JSON.stringify(observed.sort())) }),
        attempts: game.attempts.length, ...(independent && { verifiedPayers: payers.size }), ...(managed && { automatic }), collected: display(received), repaid: display(returned), released: display(unused), refused, inactive })
    }
    check(games.length)
    if (managed) {
      for (const actor of channelPlayers(p)) {
        const { sender, receiver } = await port.snapshot(actor, 'V')
        check(sender.local === receiver.remote && receiver.local === sender.remote && !sender.offered &&
          !sender.received && !receiver.offered && !receiver.received)
      }
      process.stdout.write(`${JSON.stringify({
        chain: 'Fiber testnet', version: '0.11.0-rc2', managed: true, checked: hashes.size, games,
        ...(commitments && { auditedAt: new Date().toISOString() }),
      }, null, 2)}\n`)
      return
    }
    if (independent) {
      const signers = []
      const channels = new Set<string>()
      const funding = new Set<string>()
      for (const [actor, proof] of devices) {
        const { channelId, outpoint, sender, receiver } = await port.snapshot(actor, 'V')
        check(sender.local === receiver.remote && receiver.local === sender.remote && !sender.offered &&
          !sender.received && !receiver.offered && !receiver.received)
        check(!channels.has(channelId) && !funding.has(outpoint))
        channels.add(channelId)
        funding.add(outpoint)
        signers.push({ actor, wallet: digest(p.nodes[actor].key).slice(0, 12),
          funding: digest(outpoint).slice(0, 12), ...proof.summary(channelId) })
      }
      check(games.some(game => game.verifiedPayers === players.length), 'DEVICE_FULL_GAME_REQUIRED')
      process.stdout.write(`${JSON.stringify({
        chain: 'Fiber testnet', version: '0.11.0-rc2', independent: true, checked: hashes.size, games,
        signers, auditedAt: new Date().toISOString(),
      }, null, 2)}\n`)
      return
    }
    const device = devices.get('P10')
    const { channelId, outpoint, sender, receiver } = await port.snapshot('P10', 'V')
    check(sender.local === receiver.remote && receiver.local === sender.remote && !sender.offered && !sender.received &&
      !receiver.offered && !receiver.received)
    const summary = {
      chain: 'Fiber testnet', version: '0.11.0-rc2', wallet: digest(p.nodes.P10.key).slice(0, 12),
      funding: digest(outpoint).slice(0, 12), available: display(sender.local), checked: hashes.size, games,
      ...(device && { pairedBrowser: device.summary(channelId) }),
      ...(commitments && { auditedAt: new Date().toISOString() }),
    }
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`)
  } finally {
    for (const device of devices.values()) device.close()
    await db.end()
  }
}

main().catch(() => {
  process.stderr.write('Verification incomplete. Check the paired wallet, active transfers and original journal.\n')
  process.exitCode = 1
})
