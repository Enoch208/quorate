import ArrowLeft02Icon from '@hugeicons/core-free-icons/ArrowLeft02Icon'
import { Workspace } from '../../../components/dashboard/workspace'
import { Icon } from '../../../components/icon'
import { recoverySummary } from '../../../lib/recovery'
import report from '../../../public/evidence-data/recovery.json'
import { Replay } from './replay'
import '../evidence.css'
import '../receipt-check.css'
import './recovery.css'

export const metadata = { title: 'Recovery lab — Quorate' }

export default function RecoveryPage() {
  const summary = recoverySummary(report)
  return (
    <Workspace>
      <div className="evidence recovery">
        <div className="workspace-head">
          <h1>Recovery lab</h1>
          <a className="text-link" href="/evidence#F11"><Icon icon={ArrowLeft02Icon} />Evidence</a>
        </div>
        <div className="evidence-intro">
          <p>Can a restart charge you twice? Compare the wallets with the booking ledger.</p>
          <p>Recorded locally with simulated wallets. No live funds moved.</p>
        </div>
        <Replay summary={summary} />
      </div>
    </Workspace>
  )
}
