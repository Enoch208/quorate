import type { ReplacementCommand, ReplacementView } from './replacement.ts'
import type { PracticeLineupCommand, PracticeLineupView } from './practice-lineup.ts'

import type { InboxCommand, InboxView } from './inbox.ts'
import type { SupportCommand, SupportView } from './support.ts'
import type { WeeklyCommand, WeeklyView } from './weekly.ts'
import type { AdmissionCommand, AdmissionView } from './admission.ts'
import type { CombineCommand, CombineView } from './combine.ts'
import type { VenueReport } from './report.ts'

export type CalendarDecision = { request: string; hold: string; booking: string | null; attested: true }
export type CalendarReview = {
  status: 'checking' | 'booked' | 'declined'
  startedAt: string
  observedAt?: string
  request?: string
}

export type Command =
  | PracticeLineupCommand
  | CombineCommand
  | WeeklyCommand
  | SupportCommand
  | InboxCommand
  | AdmissionCommand
  | ReplacementCommand
  | { action: 'offer'; venue: string; resource: string; timeZone: string; startsAt: string; endsAt: string; deadline: string }
  | { action: 'reduce'; offer: string; floor: string; effectiveAt: string | null; attested: true }
  | { action: 'publish'; offer: string }
  | { action: 'login'; code: string }
  | { action: 'switch'; role: string }
  | { action: 'logout' | 'create' }
  | { action: 'grant'; id: string; version: number; calendarReference: string; attested: true }
  | {
      action: 'join' | 'leave' | 'close' | 'cancel' | 'confirm' | 'reject' | 'claim'
      id: string
      version: number
      calendar?: CalendarDecision
      limit?: string
      weeklyVersion?: number
    }

export type VenueCalendar = {
  mode: 'operator'
  resource: string
  timeZone: string
  endsAt: string
  practice: boolean
}

export type Reduction = { previous: string; revision: string; prior: string; effectiveAt: string }
export type Slot = {
  exactEight?: true
  venue: string
  startsAt: string
  deadline: string
  total: string
  inventory?: VenueCalendar
  reduction?: Reduction
}

export type Proof = {
  replacement?: true
  kind: 'hold' | 'refund' | 'compensation'
  amount: string
  status: string
  hash: string | null
  fee: string | null
  verifiedAt: string | null
  sender: string | null
  receiver: string | null
}

export type LiveGame = Slot & {
  practiceLineup?: PracticeLineupView
  weeklyCeiling?: string
  weeklyVersion?: number
  combine?: CombineView
  admission?: AdmissionView
  replacement?: ReplacementView
  inventory?: VenueCalendar & {
    status: 'pending' | 'leased' | 'booked' | 'released' | 'cancelled'
    expiresAt: string
    calendarReference?: string
    review?: CalendarReview
    canGrant: boolean
    amendments: number
  }
  walletRequest?: { url: string; expiresAt: string; amount: string; index: number; count: number }
  id: string
  version: number
  captain: boolean
  count: number
  pendingCount: number
  price: string | null
  nextPrice: string | null
  state:
    | 'open'
    | 'settling'
    | 'funded'
    | 'booked'
    | 'admitting'
    | 'admission-funded'
    | 'recovering'
    | 'unfilled'
    | 'cancelled'
    | 'rejected'
  reference: string | null
  canJoin: boolean
  canLeave: boolean
  canClose: boolean
  canCancel: boolean
  canConfirm: boolean
  canReject: boolean
  canClaim: boolean
  limit: string | null
  status: string
  held: string
  paid: string
  released: string
  owed: string
  received: string
  totals: { paid: string; received: string; owed: string; released?: string }
  proofs: Proof[]
  warning: string | null
}

export type TestnetView = {
  judge?: true
  running?: Pick<LiveGame, 'state' | 'count' | 'pendingCount'>
  reduceAt?: string
  canReduce?: boolean
  report?: VenueReport
  substitute?: true
  weekly?: WeeklyView
  support?: SupportView
  inbox?: InboxView
  phoneOrigin?: string
  phoneWalletOrigin?: string
  device?: boolean
  phone?: boolean
  weeklyPhone?: true
  operatorDesk?: boolean
  offer?: string
  practiceDesk?: boolean
  wallet?: 'interactive' | 'prepared'
  enabled: boolean
  reason: string | null
  actor: string | null
  slot: Slot | null
  canCreate: boolean
  games: (Slot & { id: string; state: LiveGame['state'] })[]
  game: LiveGame | null
}
