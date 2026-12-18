import ArrowDown01Icon from '@hugeicons/core-free-icons/ArrowDown01Icon'
import Calendar03Icon from '@hugeicons/core-free-icons/Calendar03Icon'
import { useRef, useState } from 'react'
import { mandateDraft } from '../../lib/mandate'
import { dateLabel, maximum, type WeeklyCommand, type WeeklyRule, type WeeklyView } from '../../lib/weekly'
import { Icon } from '../icon'
import type { Submit } from './client'
import { WeeklyEditor } from './weekly-editor'
import { useWeeklyKey, WeeklyKey } from './weekly-key'
import { MandateReceiptView, MandateReview } from './weekly-mandate'
import './weekly.css'

type Props = { weekly?: WeeklyView; busy: boolean; submit: Submit; offline?: boolean; expanded?: boolean }
type Change = (operation: WeeklyCommand['operation'], extra?: Pick<WeeklyCommand['data'], 'terms' | 'date'>) => void
type Step = { kind: 'edit' | 'revoke'; version: number } |
  { kind: 'sign'; version: number; command: WeeklyCommand; rule: WeeklyRule; identity: string }

function inputs(rule: WeeklyRule) {
  const { mode, first, from, to, limit, monthly } = rule
  return { mode, first, from, to, limit, monthly }
}

function Schedule({ view, rule, busy, change }: { view: WeeklyView; rule: WeeklyRule; busy: boolean; change: Change }) {
  const when = (instant: string) => new Intl.DateTimeFormat('en-GB', {
    timeZone: rule.timeZone, month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
  }).format(new Date(instant))
  const paused = rule.status === 'paused'
  return (
    <>
      <h3>{rule.venue} · {rule.practice ? 'Practice schedule' : rule.resource}</h3>
      <p>{rule.mode === 'auto' ? 'Auto-join' : rule.mode === 'ask' ? 'Ask each time' : 'Remind me'} · {rule.from}–{rule.to} · {rule.timeZone}</p>
      <p>Up to {rule.limit} per game, {rule.monthly} per month and {maximum(rule, rule.skipped)} across six weeks in test CKB.</p>
      <p className="fine">Scheduled by you · Version {rule.version} · {when(rule.recordedAt)}.
        {rule.mode === 'auto' ? ' Your local agent can pay while you’re away when this schedule is active.' :
          ' Every payment requires approval.'}</p>
      <div className="weekly-months">
        {view.months.map(line => (
          <section key={line.month}>
            <h3>{new Date(`${line.month}-01`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</h3>
            <dl className="ledger">
              <div><dt>Gross paid</dt><dd>{line.paid}</dd></div>
              <div><dt>Reserved or pending</dt><dd>{line.reserved}</dd></div>
              <div><dt>Remaining</dt><dd>{line.remaining}</dd></div>
            </dl>
          </section>
        ))}
      </div>
      <p className="fine">All games in this profile count towards the month of kick-off in test CKB. Refunds don’t increase the budget. Released holds free it up.</p>
      {view.inviteOnly && <p className="fine">Only this invitation shows game details. Use each game’s own link to review it.</p>}
      <ol className="weekly-weeks">
        {view.weeks.map(week => (
          <li key={week.date}>
            <div className="weekly-date">
              <b>{dateLabel(week.date, rule.timeZone)}</b>
              {!week.past && !week.matches.some(m => m.joined) && (
                <button type="button" className="plain" disabled={busy}
                  id={week.skipped ? undefined : `skip-${week.date}`}
                  aria-label={`${week.skipped ? 'Restore' : 'Skip'} ${week.date}`}
                  onClick={() => change(week.skipped ? 'restore' : 'skip', { date: week.date })}>
                  {week.skipped ? 'Restore' : 'Skip'}
                </button>
              )}
            </div>
            {week.skipped ? <p className="fine">Skipped</p> :
              week.matches.length === 0 ? !view.inviteOnly && (
                <p className="fine">{week.past ? 'No matching game' : paused ? 'Paused' : 'No game published yet'}</p>
              ) :
                week.matches.map(game => (
                  <div key={game.id}>
                    <p>{game.status}</p>
                    <p className="fine">Kick-off {when(game.startsAt)} · Join by {when(game.deadline)}</p>
                    {[game.paid, game.reserved, game.released].some(value => value !== '0.00') && (
                      <dl className="ledger">
                        {game.paid !== '0.00' && <div><dt>Gross paid</dt><dd>{game.paid} test CKB</dd></div>}
                        {game.reserved !== '0.00' && <div><dt>Reserved or pending</dt><dd>{game.reserved} test CKB</dd></div>}
                        {game.released !== '0.00' && <div><dt>Hold released</dt><dd>{game.released} test CKB</dd></div>}
                      </dl>
                    )}
                    {!view.inviteOnly && game.id !== view.context && <a className="plain" href={`/dashboard/testnet/${game.id}`}>
                      {game.joined ? 'View game' : rule.mode === 'ask' ? 'Review invitation' : 'View invitation'}
                    </a>}
                  </div>
                ))}
          </li>
        ))}
      </ol>
    </>
  )
}

export function WeeklyPanel({ weekly, busy, submit, offline, expanded }: Props) {
  const [step, setStep] = useState<Step | null>(null)
  const [notice, setNotice] = useState('')
  const summary = useRef<HTMLElement>(null)
  const agent = weekly?.inviteOnly ? undefined : weekly?.agent
  const local = useWeeklyKey(agent)
  const identity = JSON.stringify(agent ?? null)
  if (!weekly) return null
  if (weekly.otherInvite) return <p className="fine">Manage weekly football from the invitation you used to set it up.</p>
  const { context, rule, version } = weekly
  const current = rule && rule.status !== 'revoked' ? rule : undefined
  const source = current ?? weekly.source
  const initial = current ? inputs(current) : weekly.defaults
  const status = weekly.expired ? 'Ended' : current ? current.status === 'paused' ? 'Paused' : 'Active' : rule ? 'Revoked' : 'Set up'
  const send = async (command: WeeklyCommand) => {
    if (busy || (step && version !== step.version)) return
    const trigger = document.activeElement
    if (await submit(command)) {
      const result = { save: 'Schedule saved.', pause: 'Schedule paused.', resume: 'Schedule resumed.',
        skip: 'Week skipped.', restore: 'Week restored.', revoke: 'Schedule revoked.' }
      setNotice(result[command.operation])
      setStep(null)
      if (document.activeElement === trigger || document.activeElement === document.body) summary.current?.focus()
    }
  }
  const change: Change = (operation, extra = {}) => {
    if (busy || (step && version !== step.version)) return
    const command: WeeklyCommand = { action: 'weekly', operation, version, data: { context, ...extra } }
    if (current?.mode !== 'auto' && extra.terms?.mode !== 'auto') return void send(command)
    if (!source || !initial || !agent) {
      setNotice('Reconnect the dedicated agent to manage auto-join.')
      return
    }
    const before: WeeklyRule = current ?? { ...source, ...initial, version, status: 'active', skipped: [], recordedAt: '' }
    setNotice('')
    setStep({ kind: 'sign', command, version, rule: mandateDraft(before, command), identity })
  }
  const enter = (kind: 'edit' | 'revoke') => {
    setNotice('')
    setStep({ kind, version })
  }
  const cancel = () => setStep(null)
  const waiting = current?.status === 'active' && weekly.weeks.find(week => !week.past && !week.skipped &&
    week.matches.some(m => m.available && Date.parse(m.deadline) > Date.now()))
  return (
    <details className="weekly" open={expanded}>
      <summary ref={summary}><Icon icon={Calendar03Icon} />Weekly football
        <span>{waiting ? 'Game available' : status}</span><Icon icon={ArrowDown01Icon} />
      </summary>
      <div className="weekly-body">
        {notice && <p role="status">{notice}</p>}
        {weekly.block && <p className="fiber-warning">{weekly.block}</p>}
        {agent && <WeeklyKey agent={agent} local={local} />}
        {step && (step.version !== version || (step.kind === 'sign' && step.identity !== identity)) ? (
          <><p role="alert">Your schedule changed. Review the latest details.</p>
            <button type="button" className="plain" onClick={cancel}>Go back</button></>
        ) : step?.kind === 'sign' ? (
          <MandateReview view={weekly} rule={step.rule} command={step.command} ready={local.ready}
            busy={busy} offline={offline} cancel={cancel} submit={send} />
        ) : step?.kind === 'edit' && source && initial ? (
          <WeeklyEditor source={source} initial={initial} editing={!!current} skipped={current?.skipped ?? []} busy={busy} inviteOnly={weekly.inviteOnly}
            auto={local.ready && !!agent && !!weekly.challenge && !!source.resource && agent.actor !== source.captain && !offline}
            cancel={cancel} onSave={terms => change('save', { terms })} />
        ) : step?.kind === 'revoke' ? (
          <>
            <h3>Revoke this schedule?</h3>
            <p>New weekly prompts and limits will stop. To release an existing hold, leave that game before joining closes.</p>
            <div className="actions">
              <button className="pill" type="button" disabled={busy} onClick={() => change('revoke')}>Confirm revocation</button>
              <button className="plain" type="button" disabled={busy} onClick={cancel}>Cancel</button>
            </div>
          </>
        ) : current ? (
          <>
            <Schedule view={weekly} rule={current} busy={busy} change={change} />
            <p className="fine">{current.mode === 'auto' ? 'Revoking stops new payments. Only unsettled holds can be released.' :
              'Changes apply to future joins only. Open any game to manage your existing place.'}</p>
            <div className="actions">
              {!weekly.expired && <button type="button" disabled={busy} className="plain"
                onClick={() => change(current.status === 'active' ? 'pause' : 'resume')}>{current.status === 'active' ? 'Pause' : 'Resume'}</button>}
              {!weekly.expired && <button type="button" disabled={busy} className="plain" onClick={() => enter('edit')}>Edit schedule</button>}
              <button type="button" disabled={busy} className="plain"
                onClick={() => current.mode === 'auto' ? change('revoke') : enter('revoke')}>Revoke</button>
            </div>
          </>
        ) : expanded && !agent?.approvalKey ? null : (
          <>
            {rule?.status === 'revoked' && <p className="fine">Revoked · Version {rule.version} · {new Date(rule.recordedAt)
              .toLocaleString('en-GB', { timeZone: rule.timeZone, dateStyle: 'medium', timeStyle: 'short' })} · {rule.timeZone}</p>}
            <p>{weekly.inviteOnly ? 'Set your limits for six weeks. Open each game from its own invitation.' :
              'See matching games here for six weeks.'} Choose how you want to join.</p>
            {source && initial ? <button type="button" disabled={busy} className="plain" onClick={() => enter('edit')}>Set up weekly football</button> :
              <p className="fine">Open a game invitation to start a schedule for that venue.</p>}
          </>
        )}
        {!step && <MandateReceiptView view={weekly} />}
      </div>
    </details>
  )
}
