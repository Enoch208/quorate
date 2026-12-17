'use client'

import ArrowLeft02Icon from '@hugeicons/core-free-icons/ArrowLeft02Icon'
import CloudOffIcon from '@hugeicons/core-free-icons/CloudOffIcon'
import LockKeyholeIcon from '@hugeicons/core-free-icons/LockKeyholeIcon'
import RefreshCcwIcon from '@hugeicons/core-free-icons/RefreshCcwIcon'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import type { TestnetView } from '../../lib/testnet'
import { Arrow } from '../brand'
import { Icon } from '../icon'
import { type Submit, useTestnet } from './client'
import { Inbox } from './inbox'
import { SupportPanel } from './support'
import { WeeklyPanel } from './weekly'
import { ReportPanel } from './report'
import { TestnetGame } from './game'
import { stage, TestnetList } from './list'
import { type ApprovalWallet, deviceNotice, phoneNotice } from './wallet'

const roles = ['P01', 'P02', 'P03', 'P04', 'P05', 'P06', 'P07', 'P08', 'P09', 'P10', 'P11', 'V'] as const

type RoleProps = { actor: string; busy: boolean; submit: Submit; phoneOnly: boolean; substitute?: true; judge?: true }

function PracticeRoles({ actor, busy, submit, phoneOnly, substitute, judge }: RoleProps) {
  const [selection, select] = useState(actor)
  const available = judge ? ['P01', 'V', 'P10', ...roles.slice(1, 9)] :
    roles.filter(item => (!phoneOnly || item !== 'P10') && (substitute || item !== 'P11'))
  const role = available.find(item => item === selection)
  const disabled = busy || !role || role === actor
  function change(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!disabled) void submit({ action: 'switch', role })
  }
  return (
    <form className="fiber-roles" onSubmit={change}>
      <label htmlFor="practice-role">Practice role</label>
      <select id="practice-role" value={selection} onChange={event => select(event.target.value)} disabled={busy}>
        {available.map(value => (
          <option key={value} value={value}>
            {value === 'P01' ? 'P01 · Captain' : value === 'V' ? 'V · Venue' : value === 'P10' ? (judge ? 'P10 · You' : 'P10 · Wallet') :
              value === 'P11' ? 'P11 · Substitute' : `${value} · Player`}
          </option>
        ))}
      </select>
      <button className="plain" type="submit" disabled={disabled}>Switch role</button>
    </form>
  )
}

function Access({ submit, busy, phone, device, weekly, judge }: {
  submit: Submit; busy: boolean; phone: boolean; device?: boolean; weekly?: boolean; judge?: true
}) {
  const code = useRef<HTMLInputElement>(null)
  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const value = code.current?.value.trim()
    if (!value || busy) return
    event.currentTarget.reset()
    if (!await submit({ action: 'login', code: value })) requestAnimationFrame(() => code.current?.focus())
  }
  return (
    <form className="fiber-access records-empty" onSubmit={connect}>
      <Icon icon={LockKeyholeIcon} />
      <h2>{judge ? 'Can you get the game on?' : weekly ? 'Weekly football' : phone ? 'Open your invitation' : 'Connect your test profile'}</h2>
      <p>{judge ? 'Use one judge code to captain the team, choose your limit as the tenth player and confirm as the venue. No phone or wallet needed.' :
        weekly ? 'Enter your weekly wallet code. You’ll review the games and set a spending limit before any automatic payments.' :
        phone ? 'Enter your P10 access code to see the game and choose your limit in test CKB.' :
        'Enter the access code for your role. The captain publishes the game, the venue approves the slot and each player reviews their share.'}</p>
      <label>
        {judge ? 'Judge code' : 'Access code'}
        <input ref={code} type="password" autoComplete="off" autoCapitalize="none" spellCheck={false}
          required maxLength={128} pattern=".*\S.*" disabled={busy} aria-describedby="code-hint" />
      </label>
      <div className="fine" id="code-hint">Keep wallet keys and recovery phrases private.</div>
      <button type="submit" disabled={busy} className="pill">{busy ? 'Connecting…' : judge ? 'Open judge desk' : phone ? 'View invitation' : 'Connect profile'} <Arrow /></button>
      {judge ? null : weekly ? <p className="fine">This managed wallet uses test CKB. Your personal phone wallet stays separate.</p> :
        phone ? <p className="fine">{device ? deviceNotice : phoneNotice}</p> : <a className="text-link" href="/demo">Try the demo without a code</a>}
    </form>
  )
}

function Unavailable({ view, refresh }: { view: TestnetView; refresh: () => void }) {
  return (
    <div className="records-empty">
      <Icon icon={CloudOffIcon} />
      <h2>Fiber testnet is unavailable</h2>
      <p>{view.reason || 'Live Fiber payments are switched off for this workspace.'}</p>
      {!view.phone && !view.weeklyPhone && (
        <>
          <p className="fine">Live reviews need a private invitation. The public demo never sends payments.</p>
          <details className="fiber-onboarding">
            <summary>How to use a reviewer invitation</summary>
            <ol>
              <li>Open your private pairing link on one device in regular Safari or Chrome. Create your wallet and leave the tab open.</li>
              <li>Wait for the operator’s test grant. Open the channel once and wait for Ready. Test CKB has no cash value.</li>
              <li>Open the game link in the same browser. Use your player code, set your limit, then approve or decline in the wallet tab.</li>
              <li>Check your receipt. If money is due, reopen the same wallet and claim it. Check for a confirmed payment before counting it as received.</li>
            </ol>
            <p>Keep your browser data until the review ends. Clearing it can remove access to this test wallet.</p>
          </details>
        </>
      )}
      <div className="actions">
        {!view.phone && <a className="pill" href="/demo">Try the booking demo <Arrow /></a>}
        {!view.phone && !view.weeklyPhone && <a className="plain" href="/evidence#check-receipt">Check a receipt</a>}
        <button type="button" className="plain" onClick={refresh}>Check again</button>
      </div>
    </div>
  )
}

export function TestnetPortal({ id }: { id?: string }) {
  const { view, busy, checking, failure, refresh, submit } = useTestnet(id)
  const actor = view?.actor
  const phone = view?.phone === true
  const practiceDesk = view?.practiceDesk === true && !view.operatorDesk && !phone
  const wallet: ApprovalWallet | undefined = phone ? { kind: 'phone', origin: view.phoneWalletOrigin, device: view.device }
    : view?.wallet === 'interactive' ? { kind: 'local' } : undefined
  const blocked = !!(failure || view?.reason)
  const restricted = phone || !!view?.weeklyPhone || !!view?.judge || (!!id && !view)
  useEffect(() => {
    if (!restricted) return
    const stopSearch = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') event.stopPropagation()
    }
    document.addEventListener('keydown', stopSearch, true)
    return () => document.removeEventListener('keydown', stopSearch, true)
  }, [restricted])
  return (
    <div className="booking fiber" data-phone={restricted}>
      <div className="workspace-head">
        <h1 tabIndex={-1}>{restricted && <span className="crest" aria-hidden="true" />}Fiber testnet</h1>
        {actor && (
          <button className="join-link" type="button" onClick={() => submit({ action: 'logout' })} disabled={busy}>
            Disconnect
          </button>
        )}
      </div>
      {((id && (!restricted || view?.judge)) || actor) && (
        <div className="fiber-meta">
          {id && !phone && <a className="plain" href="/dashboard/testnet"><Icon icon={ArrowLeft02Icon} />Testnet games</a>}
          {actor && <span>{view?.running ? 'Watching the game' : actor === 'V' ? 'Venue operator' : actor === 'P01' ? 'Captain P01' : `Player ${actor}`}</span>}
          {actor && (
            <button className={phone ? 'plain' : 'icon-button'} type="button" aria-label="Refresh testnet" onClick={refresh} disabled={busy || checking}>
              <Icon icon={RefreshCcwIcon} />
              {phone && (checking ? 'Checking…' : 'Refresh')}
            </button>
          )}
          {actor && view?.inbox && <Inbox key={actor + (id ?? '')} inbox={view.inbox} busy={busy}
            submit={submit} refresh={refresh} />}
          {actor && practiceDesk && !view.running && (
            <PracticeRoles key={actor} actor={actor} busy={busy} submit={submit} phoneOnly={!!view.phoneOrigin}
              substitute={view.substitute} judge={view.judge} />
          )}
        </div>
      )}
      {view?.judge && <p className="fine judge-note">Real Fiber testnet game on team-run prepared wallets. All amounts are in test CKB with no cash value.</p>}
      {failure && (
        <div role="alert" className="fiber-warning">
          {failure} <button type="button" className="plain" disabled={busy} onClick={refresh}>Refresh</button>
        </div>
      )}
      {!view && !failure && <p className="dash-loading" role="status">Checking testnet access…</p>}
      {view && !view.enabled && <Unavailable view={view} refresh={refresh} />}
      {view?.enabled && (
        <>
          {view.reason && <p className="fiber-warning" role="status">{view.reason}</p>}
          {view.running ? (
            <section className="records-empty" role="status">
              <h2>{stage[view.running.state]}</h2>
              <p>{view.running.count} of 10 players · {view.running.pendingCount} pending</p>
              <p>This page updates automatically. You can start when the desk is free.</p>
            </section>
          ) : phone && (!id || (actor && actor !== 'P10')) ? (
            <p role="status">Open the phone invitation from your captain and use your P10 access code.</p>
          ) : !actor ? <Access busy={busy} submit={submit} phone={phone} device={view.device} weekly={view.weeklyPhone} judge={view.judge} /> : id ? (
            view.game?.id === id ? (
              <TestnetGame key={`${actor}-${id}`} actor={actor} game={view.game} submit={submit}
                blocked={blocked || checking} busy={busy} stale={!!failure} checking={checking}
                practiceDesk={practiceDesk} judge={view.judge} phoneOrigin={phone ? undefined : view.phoneOrigin} wallet={wallet} />
            ) : <p role="status">This invitation isn’t available for your profile. Ask the captain for the current link.</p>
          ) : view.weeklyPhone && !view.games.length ? null : <TestnetList view={view} submit={submit} busy={busy || blocked} />}
          {actor && view.support && <SupportPanel key={`support-${actor}-${id}`} support={view.support}
            submit={submit} busy={busy || !!failure} />}
          {actor && view.weekly && <WeeklyPanel key={actor + (id ?? '')} weekly={view.weekly} expanded={view.weeklyPhone}
            offline={!!view.reason} busy={busy || !!failure} submit={submit} />}
          {actor === 'V' && view.report && !phone && <ReportPanel report={view.report} current={id} stale={!!failure} />}
        </>
      )}
    </div>
  )
}
