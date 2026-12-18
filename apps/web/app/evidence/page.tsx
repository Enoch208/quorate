import ArrowUp02Icon from '@hugeicons/core-free-icons/ArrowUp02Icon'
import { Workspace } from '../../components/dashboard/workspace'
import { Icon } from '../../components/icon'
import { Holds, JudgeRoute } from './guide'
import { ReceiptCheck } from './receipt-check'
import { groups, type Scenario, session } from './runs'
import '../dashboard/records.css'
import './evidence.css'
import './receipt-check.css'

export const metadata = {
  title: 'Testnet evidence — Quorate',
  description: 'Private Fiber testnet results for bookings, refunds, restarts and wallet maintenance. The hosted demos are simulations.',
}

function EvidenceRow({ scenario, partial }: { scenario: Scenario; partial?: boolean }) {
  const { id, title, result, figure, digests, local, missing } = scenario
  return (
    <li id={id} className="evidence-row">
      <h3><span className="record-icon">{id}</span>{title}</h3>
      <p className="evidence-result">{result}</p>
      {figure && (
        <dl>
          <dt>{figure[0]}</dt>
          <dd>{figure[1]}{typeof figure[1] === 'string' && <small> test CKB</small>}</dd>
        </dl>
      )}
      {id === 'F19' && <Holds />}
      <div className="evidence-source">
        <span>{partial ? 'Partial' : 'Recorded on testnet'}</span>
        <time dateTime={session.isoDate}>{session.date}</time>
        {digests?.map(([label, digest]) => <span key={digest}>{label} <code>{digest}</code></span>)}
        <a className="text-link" href={`/evidence/records#${id}`}>Read {id} record</a>
        {id === 'F11' && <a className="text-link" href="/evidence/recovery">Replay a local restart</a>}
        {id === 'F07' && <a className="text-link" href="/evidence?recording=B#check-receipt">Verify recording B</a>}
      </div>
      {local && <p className="evidence-note"><strong>Local test</strong> {local}</p>}
      {missing && <p className="evidence-note">{missing}</p>}
    </li>
  )
}

export default async function EvidencePage({ searchParams }: { searchParams: Promise<{ recording?: string | string[] }> }) {
  const { recording } = await searchParams
  return (
    <Workspace>
      <div className="evidence">
        <div className="workspace-head"><h1>Testnet evidence</h1></div>
        <div className="evidence-intro">
          <p>{session.introduction}</p>
          <p>{session.disclosure}</p>
        </div>
        <JudgeRoute />
        <ReceiptCheck initial={recording === 'B' || recording === 'A0' ? recording : 'A'} />
        {groups.map(({ title, scenarios, partial }) => (
          <section key={title} aria-label={title}>
            <h2>{title}</h2>
            <ul className="game-rows">
              {scenarios.map(scenario => <EvidenceRow key={scenario.id} scenario={scenario} partial={partial} />)}
            </ul>
          </section>
        ))}
        <a className="text-link" href="#workspace-content">Back to top <Icon icon={ArrowUp02Icon} /></a>
      </div>
    </Workspace>
  )
}
