'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Logo, Mode, Arrow } from './brand'
import { SiteSearch } from './search'

const captains = [
  ['Sharing the cost', '#captains'],
  ['If the game falls through', '#fallback'],
  ['When more players join', '/demo/returns'],
]
const games = [
  ['Riverside five-a-side', '/demo'],
  ['A paid game', '/demo/returns'],
]

function GridIcon({ name }: { name: 'search' | 'menu' | 'close' }) {
  return (
    <svg aria-hidden="true" width="20" height="20" viewBox="0 0 10 10" fill="currentColor">
      {name === 'menu' &&
        [1, 4, 7].flatMap((y) =>
          [1, 4, 7].map((x) => <rect key={10 * y + x} x={x} y={y} width="1.5" height="1.5" />),
        )}
      {name === 'close' &&
        [1, 2, 3, 4, 5, 6, 7].map((i) => (
          <path key={i} d={`M${i} ${i}h1.25v1.25H${i}zM${8 - i} ${i}h1.25v1.25H${8 - i}z`} />
        ))}
      {name === 'search' && (
        <path
          fillRule="evenodd"
          d="M2 1h3v1h1v1h1v2H6v1h1v1h1v1h1v1H7.7V8H6.6V7H5.5V6H5v1H2V6H1V5H0V3h1V2h1zM2 2v1H1.2v2H2v1h3V5h.8V3H5V2z"
        />
      )}
    </svg>
  )
}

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
      <a href="/demo/returns" onClick={reset}>
        Money back
      </a>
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
  const showSearch = () => {
    close()
    search.current?.showModal()
  }
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="topbar">
        <Logo />
        <nav className="desktop-only" aria-label="Main">
          <Links close={closeStart} />
        </nav>
        <div className="spacer" />
        <button className="square" onClick={showSearch} type="button" aria-label="Search">
          <GridIcon name="search" />
        </button>
        <Mode />
        <details ref={start} className="demo-list desktop-only">
          <summary>
            Try a game <Arrow />
          </summary>
          <div className="dropdown">
            <MenuLinks items={games} close={closeStart} />
          </div>
        </details>
        <button
          type="button"
          aria-label="Open menu"
          className="mobile-only square"
          aria-expanded={shown}
          onClick={() => {
            setShown(true)
            menu.current?.showModal()
          }}
        >
          <GridIcon name="menu" />
        </button>
      </header>
      <dialog className="menu" aria-label="Menu" ref={menu} onClose={() => setShown(false)}>
        <div className="topbar">
          <Logo />
          <div className="spacer" />
          <button type="button" className="square" aria-label="Search" onClick={showSearch}>
            <GridIcon name="search" />
          </button>
          <button type="button" className="square" aria-label="Close menu" onClick={close}>
            <GridIcon name="close" />
          </button>
        </div>
        {shown && (
          <nav aria-label="Mobile">
            <Links close={close} />
          </nav>
        )}
        <div className="menu-bottom">
          <Mode />
          <a className="pill dark" href="/demo" onClick={close}>
            Join game <Arrow />
          </a>
        </div>
      </dialog>
      <SiteSearch dialog={search} />
    </>
  )
}
