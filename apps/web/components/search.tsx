import { Search, X } from 'lucide-react'
import { type RefObject, useState } from 'react'
import { Arrow } from './brand'

const index = [
  ['Riverside five-a-side', '#game', 'London football Thursday time price pitch players'],
  ['Choose your private limit', '/demo', 'join cap max pay 7.20 simulation'],
  ['How it works', '#how', 'group equal split bookings'],
  ['Money back after more players join', '/demo/returns', 'return refund paid game receipt'],
  ['Does the captain cover a missing share?', '#captains', 'cost team'],
  ['Why can’t nine play?', '#short', 'group split limit'],
  ['What if we fall short?', '#fallback', 'cancel release no booking'],
  ['Can my price go up?', '#cost', 'limits share'],
  ['Does the demo use real money?', '#funds', 'test CKB wallet simulation'],
]

export function SiteSearch({ dialog }: { dialog: RefObject<HTMLDialogElement | null> }) {
  const [value, setValue] = useState('')
  const matches = index.filter((item) =>
    value
      .toLowerCase()
      .trim()
      .split(/\s+/)
      .every((term) => item.join(' ').toLowerCase().includes(term)),
  )
  return (
    <dialog className="site-search" ref={dialog} aria-label="Site search" onClose={() => setValue('')}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (matches[0]) {
            dialog.current?.close()
            location.assign(matches[0][1])
          }
        }}
      >
        <Search size={20} />
        <input
          type="search"
          aria-label="Search Quorate"
          placeholder="Search Quorate"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <button type="button" aria-label="Close search" onClick={() => dialog.current?.close()}>
          <X size={20} />
        </button>
      </form>
      <div aria-live="polite">
        {matches.map(([label, href]) => (
          <a key={href} href={href} onClick={() => dialog.current?.close()}>
            {label}
            <Arrow />
          </a>
        ))}
        {matches.length === 0 && <p>No matches. Try “limit” or “refund”.</p>}
      </div>
    </dialog>
  )
}
