import ArrowLeft02Icon from '@hugeicons/core-free-icons/ArrowLeft02Icon'
import { Workspace } from '../../../components/dashboard/workspace'
import { Icon } from '../../../components/icon'
import { groups, session } from '../runs'
import { excerpts } from './excerpts'
import '../evidence.css'

export const metadata = { title: 'Fiber run records — Quorate' }

export default function RunRecords() {
  return (
    <Workspace>
      <div className="evidence">
        <div className="workspace-head"><h1>Fiber run records</h1></div>
        <p>Excerpts from the team’s private testnet reports for {session.date}. Amounts are in test CKB.</p>
        <a className="text-link" href="/evidence"><Icon icon={ArrowLeft02Icon} />Three-minute judge route</a>
        {groups.flatMap(group => group.scenarios).map(({ id, title, missing }) => {
          const [file, heading, ...quotes] = excerpts[id]
          return (
            <section className="record-excerpt" key={id} id={id}>
              <h2>{id} · {title}</h2>
              <p className="evidence-note">docs/{file}.md · {heading}</p>
              <blockquote>{quotes.map(quote => <p key={quote}>{quote}</p>)}</blockquote>
              {missing && <p className="evidence-note">{missing}</p>}
              <a href={`/evidence#${id}`} className="text-link"><Icon icon={ArrowLeft02Icon} />Back to {id}</a>
              {id === 'F07' && <div><a href="/evidence?recording=B#check-receipt" className="text-link">Verify recording B · Late pair</a></div>}
            </section>
          )
        })}
      </div>
    </Workspace>
  )
}
