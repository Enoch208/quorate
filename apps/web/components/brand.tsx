import { display, game } from '@quorate/domain'
import ArrowRight02Icon from '@hugeicons/core-free-icons/ArrowRight02Icon'
import { Icon } from './icon'

export const price = display(game.share)
export const kickoff = 'Thu 17 Dec 2026 · 19:00–20:00 GMT'
export const testCurrency = 'Test CKB, the currency on the Fiber and CKB test networks, has no cash value, so anyone can try the simulation safely without a wallet.'

export function Logo() {
  return (
    <a href="/" aria-label="Quorate home" className="brand">
      <span className="crest" aria-hidden="true" />
      Quorate
    </a>
  )
}

export function Header() {
  return (
    <header className="topbar">
      <Logo />
      <a className="switch-game" href="/dashboard">Dashboard</a>
    </header>
  )
}

export function Arrow() {
  return <Icon icon={ArrowRight02Icon} className="arrow" size={17} />
}

export function Sky() {
  return (
    <div className="sky" aria-hidden="true">
      <div className="horizon" />
    </div>
  )
}
