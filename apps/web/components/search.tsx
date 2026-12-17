import Cancel01Icon from '@hugeicons/core-free-icons/Cancel01Icon'
import Search01Icon from '@hugeicons/core-free-icons/Search01Icon'
import { Icon } from './icon'
import { type KeyboardEvent, type RefObject, useState } from 'react'
import { Arrow, price } from './brand'

export const fiberSearch = [
  ['Live Fiber practice game', 'https://live.usequorate.xyz', 'real testnet CKB'],
  ['Recorded Fiber runs', '/evidence', 'real live CKB testnet evidence F05 F19 F07 F11 F13'],
]

const destinations = [
  ['Create a game', '/games/new', 'organise new invite publish captain pitch schedule'],
  ['Dashboard', '/dashboard', 'home overview games schedule'],
  ['My games', '/dashboard/games', 'bookings upcoming history'],
  ['Receipts', '/dashboard/receipts', 'held paid download'],
  ['Refunds', '/dashboard/refunds', 'owed received money back'],
  ['Riverside five-a-side', '#game', 'London football time price pitch players'],
  ['Set your limit', '/demo', `join cap max pay ${price} private simulation`],
  ['How it works', '#how', 'group equal split bookings invitation limit receipt deadline'],
  ['What if more players join after booking?', '#return', 'money back return refund paid game receipt'],
  ['Does the captain pay for everyone upfront?', '#captains', 'cost team cover missing share'],
  ['Why can’t nine play?', '#short', 'group split limit'],
  ['When is the pitch secured?', '#secured', 'venue staff calendar confirmation attendance missed games'],
  ['What happens if the game falls through?', '#fallback', 'cancel release no booking short'],
  ['Can I be charged more than my limit?', '#cost', 'price go up limits share'],
  ['How do I know if I’ve been paid back?', '#refund', 'refund owed received receipt money'],
  ['What is test CKB?', '#funds', 'wallet simulation demo use real money'],
  ...fiberSearch,
]

type SearchProps = { dialog: RefObject<HTMLDialogElement | null>; entries?: string[][] }

export function SiteSearch({ dialog, entries }: SearchProps) {
  const index = entries ?? destinations
  const [value, setValue] = useState('')
  function closeSearch() {
    setValue('')
    if (dialog.current) {
      dialog.current.scrollTop = 0
      dialog.current.close()
    }
  }
  function moveFocus(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key === 'Escape') {
      event.preventDefault()
      closeSearch()
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('input, a'))
    const selected = event.target instanceof HTMLElement ? items.indexOf(event.target) : -1
    if (selected < 0 || items.length < 2) return
    event.preventDefault()
    const step = event.key === 'ArrowDown' ? 1 : -1
    items[(selected + step + items.length) % items.length].focus()
  }
  const terms = value.trim().toLowerCase().split(/\s+/)
  const matches = value.trim()
    ? index.filter((item) => terms.every((term) => item.join(' ').toLowerCase().includes(term)))
    : index.slice(0, 5)
  return (
    <dialog className="site-search" ref={dialog} aria-label="Site search" onKeyDown={moveFocus}
      onCancel={closeSearch}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (value.trim() && matches[0]) {
            closeSearch()
            location.assign(matches[0][1])
          }
        }}
      >
        <Icon icon={Search01Icon} size={20} />
        <input
          type="search"
          aria-label="Search Quorate"
          placeholder="Search Quorate"
          value={value}
          onChange={(e) => {
            setValue(e.target.value)
            if (dialog.current) dialog.current.scrollTop = 0
          }}
        />
        <button type="button" aria-label="Close search" onClick={closeSearch}>
          <Icon icon={Cancel01Icon} size={20} />
        </button>
      </form>
      <div aria-live="polite">
        {matches.map(([label, href]) => (
          <a key={href} href={href} onClick={closeSearch}>
            {label}
            <Arrow />
          </a>
        ))}
        {matches.length === 0 && <p>No matches. Try “game” or “refund”.</p>}
      </div>
    </dialog>
  )
}
