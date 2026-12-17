import { display, pitch } from '@quorate/domain'
import { useEffect, useState } from 'react'
import { fromLondonInput, toLondonInput } from '../lib/fixture-time'
import type { NewGame } from '../lib/games'

export const fees = [pitch, pitch + pitch / 2n, pitch * 2n].map(display)
export const gaps = [1, 2, 4, 24]
export const hour = 3_600_000
export type Preferences = Pick<NewGame, 'venue' | 'total'> & { start: string; lead: number }
type Draft = Preferences & Pick<NewGame, 'seed'> & { review: string }
const storageKey = 'quorate-new-game'

function restore(value: string): Draft {
  const data: unknown = JSON.parse(value)
  if (data && typeof data === 'object' && 'venue' in data && 'total' in data &&
      'start' in data && 'lead' in data && 'seed' in data && 'review' in data) {
    const { venue, total, start, lead, seed, review } = data
    if (typeof venue === 'string' && venue.length <= 80 && typeof total === 'string' && fees.includes(total) &&
        typeof start === 'string' && (!start || /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(start)) &&
        typeof lead === 'number' && gaps.includes(lead) && (seed === 'nine' || seed === 'eight' || seed === 'empty') &&
        typeof review === 'string' && /^[\da-f-]{0,64}$/.test(review)) {
      const valid = venue.trim().length >= 2 && Date.parse(fromLondonInput(start)) - lead * hour > Date.now()
      return { venue, total, start, lead, seed, review: valid ? review : '' }
    }
  }
  throw new Error('Invalid game draft')
}

export function useCaptainDraft(previous?: Preferences) {
  const [fields, setFields] = useState<Draft | null>(() => previous ? { ...previous, seed: 'empty', review: '' } : null)
  const repeating = Boolean(previous)
  const [warning, setWarning] = useState('')
  useEffect(() => {
    if (repeating) return
    const start = `${toLondonInput(new Date(Date.now() + 48 * hour)).slice(0, 10)}T19:00`
    try {
      const saved = sessionStorage.getItem(storageKey)
      if (saved) {
        setFields(restore(saved))
        return
      }
    } catch {
      setWarning('Couldn’t load the draft in this tab. Check the details before publishing.')
    }
    setFields({ venue: 'Riverside', total: fees[0], start, lead: 2, seed: 'nine', review: '' })
  }, [repeating])

  function update(change: Partial<Draft>) {
    if (!fields) return
    const next = { ...fields, ...change }
    setFields(next)
    if (previous) return
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(next))
      setWarning('')
    } catch {
      setWarning('Storage unavailable. Leaving this page may lose your draft.')
    }
  }

  function clear() {
    if (previous) return
    try {
      sessionStorage.removeItem(storageKey)
    } catch {
      setWarning('Couldn’t clear the draft in this tab.')
    }
  }

  return { fields, update, warning, clear }
}
