'use client'

import ArrowUpRight01Icon from '@hugeicons/core-free-icons/ArrowUpRight01Icon'
import Cancel01Icon from '@hugeicons/core-free-icons/Cancel01Icon'
import DashboardSquare01Icon from '@hugeicons/core-free-icons/DashboardSquare01Icon'
import DocumentValidationIcon from '@hugeicons/core-free-icons/DocumentValidationIcon'
import FootballPitchIcon from '@hugeicons/core-free-icons/FootballPitchIcon'
import HelpCircleIcon from '@hugeicons/core-free-icons/HelpCircleIcon'
import ReceiptTextIcon from '@hugeicons/core-free-icons/ReceiptTextIcon'
import Link02Icon from '@hugeicons/core-free-icons/Link02Icon'
import Menu01Icon from '@hugeicons/core-free-icons/Menu01Icon'
import NetworkIcon from '@hugeicons/core-free-icons/NetworkIcon'
import PlayCircleIcon from '@hugeicons/core-free-icons/PlayCircleIcon'
import PlusSignIcon from '@hugeicons/core-free-icons/PlusSignIcon'
import Search01Icon from '@hugeicons/core-free-icons/Search01Icon'
import TransactionHistoryIcon from '@hugeicons/core-free-icons/TransactionHistoryIcon'
import UserIcon from '@hugeicons/core-free-icons/UserIcon'
import Wallet03Icon from '@hugeicons/core-free-icons/Wallet03Icon'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { formatKickoff } from '../../lib/fixture-time'
import { useMyGames } from '../../lib/game-client'
import type { GameView } from '../../lib/games'
import { Logo } from '../brand'
import { Icon } from '../icon'
import { evidenceSearch, SiteSearch } from '../search'
import { due, fixtureLink } from './data'
import { JoinDialog } from './join-dialog'

const routes = [
  { href: '/dashboard', title: 'Overview', icon: DashboardSquare01Icon },
  { href: '/dashboard/games', title: 'My games', icon: FootballPitchIcon },
  { href: '/dashboard/receipts', title: 'Receipts', icon: ReceiptTextIcon },
  { href: '/dashboard/refunds', title: 'Refunds', icon: Wallet03Icon },
]
const Games = createContext<GameView[]>([])

export function useGames() {
  return useContext(Games)
}

type WorkspaceProps = {
  children: ReactNode
  detail?: 'pending' | 'ready'
  current?: GameView
}

function activeSection(path: string) {
  if (path.startsWith('/evidence/')) return '/evidence'
  if (path.startsWith('/dashboard/testnet/')) return '/dashboard/testnet'
  if (path.startsWith('/receipts/')) return '/dashboard/receipts'
  if (path.startsWith('/games/') || path.startsWith('/join/')) return '/dashboard/games'
  return path
}

export function Workspace({ children, detail, current }: WorkspaceProps) {
  const path = usePathname()
  const section = activeSection(path)
  const testnet = section === '/dashboard/testnet' || section === '/evidence'
  const { games, error, refresh } = useMyGames(!testnet && detail !== 'pending')
  const others = (games ?? []).filter(item => item.id !== current?.id)
  const records = testnet ? [] : current && (current.captain || current.me) ? [current, ...others] : others
  const drawer = useRef<HTMLDialogElement>(null)
  const search = useRef<HTMLDialogElement>(null)
  const invite = useRef<HTMLDialogElement>(null)
  const [ready, setReady] = useState(false)
  const [shortcut, setShortcut] = useState('Ctrl K')
  const page = routes.find(item => item.href === path) ?? routes[0]
  const owed = records.filter(game => due(game) > 0n).length
  const entries = [
    ...records.map(game => [`${game.venue} · ${formatKickoff(game.startsAt)}`, fixtureLink(game), game.state]),
    ...routes.map(route => [route.title, route.href]),
    [testnet ? 'Create a demo game' : 'Create a game', '/games/new', 'organise captain'],
    ['Riverside demo', '/demo', 'try a booking'],
    ['Refund demo', '/demo/returns', 'money back'],
    evidenceSearch,
  ]
  const openSearch = useCallback(() => {
    drawer.current?.close()
    search.current?.showModal()
  }, [])
  useEffect(() => {
    setReady(true)
    if (/Mac|iPhone|iPad/.test(navigator.platform)) setShortcut('⌘ K')
    const desktop = matchMedia('(min-width: 901px)')
    function resize() {
      if (desktop.matches) drawer.current?.close()
    }
    function keys(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && !invite.current?.open) {
        event.preventDefault()
        openSearch()
      }
    }
    desktop.addEventListener('change', resize)
    document.addEventListener('keydown', keys)
    return () => {
      desktop.removeEventListener('change', resize)
      document.removeEventListener('keydown', keys)
    }
  }, [openSearch])
  const navigation = (
    <>
      <div className="rail-head">
        <Logo />
        <button className="icon-button drawer-only" type="button" aria-label="Close sidebar" onClick={() => drawer.current?.close()}><Icon icon={Cancel01Icon} /></button>
      </div>
      <button type="button" className="find-game" disabled={!ready} onClick={event => { event.currentTarget.focus(); openSearch() }}>
        <Icon icon={Search01Icon} /> Search <kbd>{shortcut}</kbd>
      </button>
      <nav aria-label="Dashboard">
        {routes.map(({ href, title, icon }) => (
          <Link key={href} href={href} aria-current={section === href ? 'page' : undefined} onClick={() => drawer.current?.close()}>
            <Icon icon={icon} />{title}
            {href === '/dashboard/refunds' && !!owed && <span>{owed}</span>}
          </Link>
        ))}
        {section === '/dashboard/testnet' && <Link href="/dashboard/testnet" aria-current="page" onClick={() => drawer.current?.close()}>
          <Icon icon={NetworkIcon} />Fiber testnet
        </Link>}
      </nav>
      <nav aria-label="Explore">
        <a href="/demo" aria-current={path === '/demo' ? 'page' : undefined}><Icon icon={PlayCircleIcon} />Booking demo<Icon icon={ArrowUpRight01Icon} className="rail-exit" /></a>
        <a href="/demo/returns" aria-current={path === '/demo/returns' ? 'page' : undefined}><Icon icon={TransactionHistoryIcon} />Refund demo<Icon icon={ArrowUpRight01Icon} className="rail-exit" /></a>
        <Link href="/evidence" aria-current={section === '/evidence' ? 'page' : undefined} onClick={() => drawer.current?.close()}>
          <Icon icon={DocumentValidationIcon} />Recorded Fiber runs
        </Link>
      </nav>
      <div className="rail-bottom">
        <a href="/#questions"><Icon icon={HelpCircleIcon} />Help & FAQs</a>
        <div className="workspace-info">
          <Icon icon={testnet ? NetworkIcon : UserIcon} />
          {section === '/evidence' ? <div>Recorded runs<small>Read only</small></div>
            : testnet ? <div>Fiber testnet<small>Test CKB only</small></div> : <div>Demo workspace<small>Linked to this browser</small></div>}
        </div>
      </div>
    </>
  )
  return (
    <div className="workspace">
      <a className="skip" href="#workspace-content">Skip to content</a>
      <aside className="rail">{navigation}</aside>
      <dialog ref={drawer} className="rail" aria-label="Sidebar">{navigation}</dialog>
      <main id="workspace-content">
        <div className="workspace-mobile">
          <button className="icon-button" type="button" aria-label="Open sidebar" disabled={!ready} onClick={event => { event.currentTarget.focus(); drawer.current?.showModal() }}><Icon icon={Menu01Icon} /></button>
          <Logo />
          <button className="icon-button" type="button" aria-label="Search games" disabled={!ready} onClick={event => { event.currentTarget.focus(); openSearch() }}><Icon icon={Search01Icon} /></button>
        </div>
        <div className="workspace-inner">
          {detail || testnet ? children : (
            <>
              <div className="workspace-head">
                <h1>{page.title}</h1>
                <button className="join-link" type="button" aria-label="Join game" disabled={!ready} onClick={event => { event.currentTarget.focus(); invite.current?.showModal() }}><Icon icon={Link02Icon} /><span>Join<span className="join-suffix"> game</span></span></button>
                <a className="pill" href="/games/new"><Icon icon={PlusSignIcon} />New game</a>
              </div>
              {error && <div role="alert" className="workspace-error">
                {error} <button type="button" className="plain" onClick={refresh}>Try again</button>
              </div>}
              {!games && !error && <p role="status" className="dash-loading">Loading games…</p>}
              {games && <Games.Provider value={games}>{children}</Games.Provider>}
            </>
          )}
        </div>
      </main>
      {!detail && !testnet && <JoinDialog dialog={invite} />}
      <SiteSearch entries={entries} dialog={search} />
    </div>
  )
}
