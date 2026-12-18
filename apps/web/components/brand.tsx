import { display, game } from '@quorate/domain'
import ArrowRight02Icon from '@hugeicons/core-free-icons/ArrowRight02Icon'
import { Icon } from './icon'

export const price = display(game.share)
export const liveGameUrl = 'https://live.usequorate.xyz'
export const testCurrency = 'Test CKB is the currency on the Fiber and CKB test networks. It has no cash value. Try this simulation without a wallet.'

export function Logo({ href = '/' }: { href?: string }) {
  return (
    <a href={href} aria-label="Quorate home" className="brand">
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
