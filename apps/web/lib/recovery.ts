import { display, game, paidGame } from '@quorate/domain'

export const faults = ['three-refunds', 'lost-reply', 'before-collection'] as const
export type Fault = typeof faults[number]
type Trial = {
  trial: number
  run: string
  fault: string
  stopped: string
  recoveryMs: number
  checkpoint: { balance: string; walletTransfers: number; recorded: number; refunds: number; outstanding: number; due: string }
  final: { transfers: number; collected: string; returned: string; retained: string }
}
type Recordings = {
  mode: string
  revision: string
  start: string
  verifiedAt: string
  planned: number
  verified: number
  runs: Trial[]
}

function requireMatch(ok: boolean) {
  if (!ok) throw new Error('Incomplete recovery recording.')
}

export function recoverySummary(record: Recordings) {
  const { verified, runs, revision, verifiedAt } = record
  requireMatch(record.mode === 'Local worker processes, PostgreSQL and simulated wallets')
  requireMatch(/^[a-f0-9]{40}$/.test(revision) && verified === record.planned && verified === runs.length)
  requireMatch(new Set(runs.map(r => r.run)).size === verified)
  for (const [i, r] of runs.entries()) {
    requireMatch(r.trial === i + 1 && /^[a-f0-9]{12}$/.test(r.run) && faults.some(f => r.fault === f))
    requireMatch(Number.isSafeInteger(r.recoveryMs) && r.recoveryMs >= 0 &&
      Date.parse(r.stopped) >= Date.parse(record.start) && Date.parse(r.stopped) + r.recoveryMs <= Date.parse(verifiedAt))
    const { checkpoint, final } = r
    const refund = r.fault === 'three-refunds'
    const lost = r.fault === 'lost-reply'
    const returned = refund ? 3n * paidGame.credit : 0n
    const expected = refund ? paidGame.gross - returned : lost ? game.share : 0n
    const obligations = refund ? paidGame.before.size : 0
    requireMatch(checkpoint.balance === display(expected) && checkpoint.refunds === (refund ? 3 : 0))
    requireMatch(checkpoint.recorded === (refund ? 29 : 0) && checkpoint.walletTransfers === checkpoint.recorded + Number(lost))
    requireMatch(checkpoint.outstanding === obligations - checkpoint.refunds &&
      checkpoint.due === display(BigInt(checkpoint.outstanding) * paidGame.credit))
    requireMatch(final.transfers === (refund ? 34 : 10) && final.retained === display(game.total))
    requireMatch(final.collected === display(refund ? paidGame.gross : game.total) &&
      final.returned === display(refund ? paidGame.returned : 0n))
  }
  return {
    revision, verifiedAt, verified,
    groups: faults.map(fault => {
      const matches = runs.filter(run => run.fault === fault)
      requireMatch(matches.length > 0)
      const times = matches.map(r => r.recoveryMs)
      return { fault, sample: matches[0], count: matches.length, min: Math.min(...times), max: Math.max(...times) }
    }),
  }
}

export type Recovery = ReturnType<typeof recoverySummary>
