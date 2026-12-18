'use client'

import Cancel01Icon from '@hugeicons/core-free-icons/Cancel01Icon'
import Menu01Icon from '@hugeicons/core-free-icons/Menu01Icon'
import Search01Icon from '@hugeicons/core-free-icons/Search01Icon'
import { type MouseEvent as ReactMouseEvent, useCallback, useEffect, useRef, useState } from 'react'
import { Logo, Arrow, liveGameUrl } from './brand'
import { Icon } from './icon'
import { SiteSearch } from './search'

const captains = [
  ['Create a game', '/games/new'],
  ['What the captain pays', '#captains'],
  ['If the game falls through', '#fallback'],
  ['When more players join', '/demo/returns'],
]
const liveGame = ['Play on Fiber testnet', liveGameUrl]
const games = [
  liveGame,
  ['Booking demo', '/demo'],
  ['Refund demo', '/demo/returns'],
]

function MenuLinks({ items, close }: { items: string[][]; close: () => void }) {
  return items.map(([title, href]) => (
    <a key={href} href={href} onClick={close}>
      {title}
      <Arrow />
    </a>
  ))
}

function Links({ close }: { close: () => void }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const reset = () => {
    setOpen(false)
    close()
  }
  const link = (title: string, href: string, className?: string) => (
    <a className={className} href={href} onClick={reset}>
      {title}
    </a>
  )
  useEffect(() => {
    if (!open) return
    function away(e: Event) {
      if (e.target instanceof Node && !root.current?.contains(e.target)) setOpen(false)
    }
    function escapeMenu(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setOpen(false)
        root.current?.querySelector('button')?.focus()
      }
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('focusin', away)
    document.addEventListener('keydown', escapeMenu)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('focusin', away)
      document.removeEventListener('keydown', escapeMenu)
    }
  }, [open])
  return (
    <>
      {link('Riverside', '#game', 'announcement')}
      {link('My games', '/dashboard/games')}
      {link('How it works', '#how')}
      <div ref={root} className="folder">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          For captains <Arrow />
        </button>
        {open && (
          <div className="dropdown">
            <MenuLinks items={captains} close={reset} />
          </div>
        )}
      </div>
      {link('FAQs', '#questions')}
    </>
  )
}

export function Navigation() {
  const menu = useRef<HTMLDialogElement>(null)
  const search = useRef<HTMLDialogElement>(null)
  const start = useRef<HTMLDetailsElement>(null)
  const [shown, setShown] = useState(false)
  const close = useCallback(() => menu.current?.close(), [])
  const closeStart = useCallback(() => {
    if (start.current) start.current.open = false
  }, [])
  useEffect(() => {
    function answer() {
      const item = document.getElementById(location.hash.slice(1))
      if (item instanceof HTMLDetailsElement) {
        item.open = true
        item.scrollIntoView()
      }
    }
    function selected(e: MouseEvent) {
      const target = e.target instanceof Element ? e.target.closest('a') : null
      if (target?.hash && target.hash === location.hash) answer()
    }
    function outside(e: Event) {
      if (e.target instanceof Node && !start.current?.contains(e.target)) closeStart()
    }
    function keys(e: KeyboardEvent) {
      if (e.key === 'Escape' && start.current?.open) {
        closeStart()
        start.current.querySelector('summary')?.focus()
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        close()
        search.current?.showModal()
      }
    }
    function resize() {
      if (window.innerWidth >= 1024) close()
    }
    answer()
    document.addEventListener('click', selected)
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    document.addEventListener('keydown', keys)
    window.addEventListener('hashchange', answer)
    window.addEventListener('resize', resize)
    return () => {
      document.removeEventListener('click', selected)
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('keydown', keys)
      window.removeEventListener('hashchange', answer)
      window.removeEventListener('resize', resize)
    }
  }, [close, closeStart])
  const showSearch = (event: ReactMouseEvent<HTMLButtonElement>) => {
    event.currentTarget.focus({ preventScroll: true })
    close()
    search.current?.showModal()
  }
  return (
    <>
      <div className="directory container">
        <nav className="desktop-only" aria-label="Main">
          <Links close={closeStart} />
        </nav>
        <a className="mobile-only" href="#how">How it works</a>
        <a className="mobile-only" href="/dashboard/games">My games</a>
        <div className="spacer" />
        <button className="square" onClick={showSearch} type="button" aria-label="Search">
          <Icon icon={Search01Icon} size={21} />
        </button>
        <details ref={start} className="demo-list desktop-only">
          <summary>
            Try a game <Arrow />
          </summary>
          <div className="dropdown">
            <MenuLinks items={games} close={closeStart} />
          </div>
        </details>
        <a className="desktop-only create-game" href="/games/new">Create a game <Arrow /></a>
        <button
          type="button"
          aria-label="Open menu"
          className="mobile-only square"
          aria-expanded={shown}
          onClick={event => {
            event.currentTarget.focus({ preventScroll: true })
            setShown(true)
            menu.current?.showModal()
          }}
        >
          <Icon icon={Menu01Icon} />
        </button>
      </div>
      <dialog className="menu" aria-label="Menu" ref={menu} onClose={() => setShown(false)}>
        <div className="menu-head">
          <Logo />
          <div className="spacer" />
          <button type="button" className="square" aria-label="Search" onClick={showSearch}>
            <Icon icon={Search01Icon} size={21} />
          </button>
          <button type="button" className="square" aria-label="Close menu" onClick={close}>
            <Icon icon={Cancel01Icon} />
          </button>
        </div>
        {shown && (
          <nav aria-label="Mobile">
            <MenuLinks items={[liveGame]} close={close} />
            <Links close={close} />
          </nav>
        )}
        <div className="menu-bottom">
          <a className="pill" href="/games/new" onClick={close}>
            Create a game <Arrow />
          </a>
        </div>
      </dialog>
      <SiteSearch dialog={search} />
    </>
  )
}
