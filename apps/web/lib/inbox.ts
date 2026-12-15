export type InboxCommand = {
  action: 'inbox'
  game: string | null
  operation: 'subscribe' | 'unsubscribe' | 'read' | 'dismiss'
  message: string | null
}

export type NoticeKind =
  | 'threshold' | 'wallet' | 'reconnect' | 'replacement' | 'replaced' | 'merge' | 'mixed'
  | 'calendar' | 'granted' | 'decision' | 'booked' | 'unfilled' | 'recovering' | 'cancelled' | 'declined'
  | 'weekly' | 'owed' | 'received' | 'caseOpened' | 'caseUpdated'

export type InboxMessage = {
  id: string
  kind: NoticeKind
  game: string
  venue: string
  startsAt: string
  timeZone: string
  practice: boolean
  at: string
  expires: string | null
  amount: string | null
  read: boolean
  resolved: boolean
  reminder: boolean
  weekly?: { date: string; mode: 'remind' | 'ask' | 'auto'; pending: boolean; opens: string | null }
}

export type InboxView = {
  game: string | null
  subscribed: boolean | null
  messages: InboxMessage[]
}
