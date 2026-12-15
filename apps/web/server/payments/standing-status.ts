import { dates, type MandateAgent, type WeeklyRule } from '../../lib/weekly.ts'
import type { Profile } from './config.ts'
import { verifyMandate } from './mandate-signature.ts'
import { standingAgent } from './standing-config.ts'
import type { Tx } from './standing-log.ts'
import { online } from './standing.ts'
import type { DB } from './store.ts'
import { localDay } from './weekly-model.ts'

async function approval(tx: Tx, agent: MandateAgent, payee: string) {
  const { wallet, actor, pool, approvalKey } = agent
  const [demo] = await tx`SELECT 1 FROM q_demo_bindings WHERE identity=${wallet}`
  if (demo) return 'wallet-conflict'
  const pins = await tx`SELECT wallet,pool,actor,approval_key,revision,digest FROM q_standing_authority
    WHERE wallet=${wallet} OR (pool=${pool} AND actor=${actor})`
  const [pin] = pins
  if (pin && (pins.length !== 1 || pin.wallet !== wallet || pin.pool !== pool ||
    pin.actor !== actor || pin.approval_key !== approvalKey)) return 'wallet-conflict'
  const [row] = await tx`SELECT revision,operation,data FROM q_weekly_rules
    WHERE pool=${pool} AND actor=${actor} ORDER BY revision DESC LIMIT 1`
  const rule: WeeklyRule | undefined = row && JSON.parse(row.data)
  if (!pin && rule?.mode !== 'auto') return approvalKey ? 'signature-required' : 'key-required'
  if (rule && rule.mode !== 'auto' && pin && row.revision > pin.revision) return 'signature-required'
  if (!pin || !rule || rule.version !== row.revision || rule.version !== pin.revision ||
    rule.mandate?.operation !== row.operation || rule.mandate?.digest !== pin.digest ||
    rule.payee !== payee || !verifyMandate(agent, rule)) return 'unverified'
  if (rule.status === 'active' && dates(rule.first)[5] < localDay(Date.now(), rule.timeZone)) return 'expired'
  return rule.status
}

// Report approval and worker availability independently. A dispatch record
// means the worker attempted a payment. Only the audit checks its outcome.
export async function standingStatus(db: DB, p: Profile) {
  const agent = p.standing && standingAgent(p, p.standing.actor)
  if (!agent) throw new Error('Choose a dedicated weekly registration or enrolled profile.')
  return db.begin('isolation level repeatable read read only', async tx => {
    const { pool, actor } = agent
    const [counts] = await tx`SELECT count(DISTINCT o.game)::int AS occurrences,
        count(d.dispatched_at)::int AS dispatches
      FROM q_standing_occurrences o LEFT JOIN q_standing_dispatches d ON d.game=o.game
      WHERE o.pool=${pool} AND o.actor=${actor}`
    return {
      actor, approval: await approval(tx, agent, p.nodes.V.key), workerOnline: await online(tx, pool),
      occurrences: counts.occurrences, dispatches: counts.dispatches,
    }
  })
}
