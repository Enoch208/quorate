'use client'

import { display, pitch } from '@quorate/domain'
import { Arrow, Logo, Sky } from '../brand'
import { useLive } from './client'
import { LiveGame } from './game'

const home = 'https://usequorate.xyz'
const evidence = `${home}/evidence`

export function LivePractice() {
  return <PracticeScreen {...useLive()} />
}

export function PracticeScreen({ view, busy, watched, error, refresh, play }: ReturnType<typeof useLive>) {
  const game = view?.current ?? view?.watching ?? (watched ? view?.previous : undefined)
  const pending = busy || !view
  const disabled = pending || !!error
  const start = () => play({ action: 'start' })
  const warning = error && (
    <p role="alert" className="live-problem">{error} <button className="plain" onClick={refresh} type="button">Refresh</button></p>
  )
  const notice = <>
    {view?.reason && <p>{view.reason}</p>}
    {view?.watching && <a className="plain" href={`${evidence}?recording=B#check-receipt`}>Verify recording B · Late pair</a>}
    {warning}
  </>
  const links = (
    <div className="actions">
      {view?.available && view.receipt && <p className="fine">This browser keeps only your latest receipt for up to 12 hours. Playing again replaces it.</p>}
      {view?.available && <button className="pill" type="button" disabled={disabled} onClick={start}>
        {busy ? 'Starting…' : view.receipt ? 'Play again' : 'Play a real testnet game'} <Arrow />
      </button>}
      <a href={evidence} className="plain">See all recorded runs</a>
      <a href={home} className="plain">Back to Quorate</a>
    </div>
  )
  return (
    <main className={game ? 'live' : 'live live-intro'}>
      <header className="live-header">
        <Logo href={home} />
        <a className="switch-game" href={evidence}>Recorded runs</a>
      </header>
      <p className="live-label">Real Fiber testnet · test CKB has no cash value · team-run prepared wallets</p>
      {game ? (
        <>
          <LiveGame game={game} receipt={view?.receipt} disabled={disabled} play={play}
            notice={notice} actions={game.complete ? links : null} />
          {view?.current && view.watching && (
            <section className="live-watch" role="status">
              <h2>Another game is running</h2>
              <p>{view.watching.players} of 10 joined. The venue has collected {view.watching.collected} test CKB
                and returned {view.watching.refunded}.</p>
            </section>
          )}
        </>
      ) : (
        <>
          <Sky />
          <div className="live-welcome">
            <h1 tabIndex={-1}>Be the tenth player.</h1>
            <p>Choose the tenth team wallet’s limit for a {display(pitch)} test CKB pitch. After collection we cancel the practice booking to show a full refund. Quorate claims it for each team wallet.</p>
            <div role="status" className="live-launch">
              {notice}
              {view?.available && <button type="button" className="pill launch" disabled={disabled} onClick={start}>
                {busy ? 'Checking the wallets…' : 'Play a real testnet game'} <Arrow />
              </button>}
              {pending && !error && !busy && <p>Checking the pitch…</p>}
              {view?.available && <p>No wallet or phone needed.</p>}
            </div>
          </div>
        </>
      )}
    </main>
  )
}
