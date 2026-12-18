import { display } from '@quorate/domain'
import { publicTeamOrigin } from '../../lib/team-origin.ts'
import { check } from '../fiber/rpc.ts'
import type { Profile } from '../payments/config.ts'
import type { Attempt } from '../payments/journal.ts'
import type { Observation, Transfer } from '../payments/port.ts'
import { acceptedChannel, deviceJournal, registered } from './records.ts'

// The gateway journal proves that the paired browser recorded a decision.
// Only the independently reconciled Fiber observations count as money paid.
export function deviceDecisions(file: string, p: Profile, actor = 'P10') {
  const journal = deviceJournal(file)
  const { db, config } = journal
  try {
    const { nodes } = registered(journal)
    const expected = p.nodes[actor]
    const profileMatches = p.independent
      ? /^P(0[1-9]|10)$/.test(actor) && actor === config.actor && config.phoneOrigin === publicTeamOrigin
      : actor === 'P10' && config.actor === undefined && p.phoneOrigin === config.phoneOrigin
    check(profileMatches && p.device && p.walletOrigin === config.origin &&
      expected?.key === nodes.P10.key && p.nodes.V.key === nodes.V.key && expected.token === nodes.P10.token &&
      new URL(expected.url).href === new URL(nodes.P10.url).href, 'DEVICE_PROFILE_CHANGED')
    const channel = acceptedChannel(file)
    const lookup = db.prepare('SELECT decision, game, amount, recorded FROM decisions WHERE hash=?')
    let approvals = 0
    let refusals = 0
    let paid = 0n
    let returned = 0n
    return {
      verify(game: string, attempt: Attempt, transfer: Transfer, observed: Observation) {
        check(transfer.hash === attempt.hash, 'DEVICE_REQUEST_CHANGED')
        if (transfer.to === actor && observed.status === 'paid') returned += transfer.amount
        if (transfer.from !== actor) return
        const approval = attempt.approval
        check(approval && transfer.to === 'V', 'DEVICE_REQUEST_CHANGED')
        const row = lookup.get(attempt.hash)
        if (approval.status === 'expired' || approval.status === 'pending') {
          check(!row && !attempt.sent && observed.status !== 'paid', 'DEVICE_DECISION_MISMATCH')
          return
        }
        check(row && (row.decision === 'approved' || row.decision === 'refused') &&
          row.game === game && row.amount === display(transfer.amount) &&
          row.decision === approval.status && typeof row.recorded === 'number' && row.recorded > 0 &&
          row.recorded < approval.until && (!attempt.verified || row.recorded <= attempt.verified),
        'DEVICE_DECISION_MISMATCH')
        if (row.decision === 'refused') {
          check(!attempt.sent && observed.status !== 'paid', 'DEVICE_DECLINE_CONFLICT')
          refusals++
        } else {
          check(attempt.sent, 'DEVICE_DECISION_MISMATCH')
          approvals++
          if (observed.status === 'paid') paid += transfer.amount
        }
      },
      summary(channelId: string) {
        check(channel === channelId, 'DEVICE_CHANNEL_CHANGED')
        check(paid > 0n, 'DEVICE_PAYMENT_REQUIRED')
        return { approvals, refusals, paid: display(paid), receivedBack: display(returned) }
      },
      close() { db.close() },
    }
  } catch (error) {
    db.close()
    throw error
  }
}
