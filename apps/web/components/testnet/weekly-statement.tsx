import Download02Icon from '@hugeicons/core-free-icons/Download02Icon'
import { useState } from 'react'
import type { MandateAgent, WeeklyRule, WeeklyView } from '../../lib/weekly'
import { Icon } from '../icon'

type Statement = NonNullable<WeeklyView['statement']>

function approval(rule: WeeklyRule) {
  const { version, id, captain, venue, resource, timeZone, practice, payee, mode, status, recordedAt,
    first, from, to, limit, monthly, skipped, mandate } = rule
  return {
    version, id, captain, venue, resource, timeZone, practice, payee, mode, status, recordedAt,
    first, from, to, limit, monthly, skipped,
    mandate: mandate && {
      operation: mandate.operation, digest: mandate.digest, signature: mandate.signature, challenge: mandate.challenge,
    },
  }
}

function download(agent: MandateAgent, statement: Statement) {
  const { actor, wallet, pool, chainHash, origin, approvalKey } = agent
  const file = {
    schema: 'quorate.weekly.statement.v1', exportedAt: new Date().toISOString(), currency: 'test CKB',
    agent: { actor, wallet, pool, chainHash, origin, approvalKey },
    versions: statement.versions.map(approval),
    decisions: statement.decisions.map(({ game, date, at, reason }) => ({ game, date, at, reason })),
    occurrences: statement.occurrences.map(({ game, date, version, limit, held, paid, released, outstanding, owed, received }) =>
      ({ game, date, version, limit, held, paid, released, outstanding, owed, received })),
  }
  const url = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' }))
  try {
    const link = document.createElement('a')
    link.download = 'quorate-weekly-statement.json'
    link.href = url
    link.click()
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 2000)
  }
}

export function WeeklyStatement({ agent, statement }: { agent: MandateAgent; statement: Statement }) {
  const [failure, setFailure] = useState(false)
  return (
    <>
      <p className="fine">Keep this file private. It includes signed approvals, invitations, agent decisions and test CKB activity.</p>
      <button type="button" className="plain" onClick={() => {
        try {
          download(agent, statement)
          setFailure(false)
        } catch {
          setFailure(true)
        }
      }}>
        <Icon icon={Download02Icon} />Download private statement
      </button>
      {failure && <p role="alert">This browser couldn’t prepare your statement. Refresh and try again.</p>}
    </>
  )
}
