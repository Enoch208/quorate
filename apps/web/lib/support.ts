export const issues = {
  amount: 'Wrong amount',
  duplicate: 'Duplicate payment',
  missing: 'Refund or release missing',
  cancelled: 'Game cancelled',
  entry: 'Denied entry',
  rule: 'I did not authorise this rule',
  wallet: 'I can’t access my wallet',
  other: 'Another issue',
}

export const replies = {
  reviewing: 'Review the evidence',
  venue: 'Flag for venue follow-up',
  claim: 'Explain how to claim',
  collected: 'Confirm the recorded charge',
  returned: 'Close with verified refund',
  released: 'Close with verified release',
}

export const messages = {
  opened: 'The player reported this payment. The venue can review the attached evidence here.',
  appealed: 'The player requested another review. The earlier decision stays on record.',
  reviewing: 'The venue is checking the booking and payment records. No action is needed from you.',
  venue: 'The venue needs to check the booking separately. Keep this reference for follow-up.',
  claim: 'The refund was ready to claim at this review. Open the booking and check the latest receipt before claiming.',
  collected: 'Both wallets confirmed the charge. The venue still needs to review the reported issue.',
  returned: 'Both wallets confirmed the return to the player. The refund appears on the linked receipt.',
  released: 'The wallets confirmed release of the unused hold. No money was collected for this line.',
}

export type Issue = keyof typeof issues
export type Reply = keyof typeof replies
export type Update = keyof typeof messages

type SupportRequest =
  | { operation: 'open'; line: string; issue: Issue; appeal?: { reference: string; revision: number } }
  | { operation: 'respond'; reference: string; revision: number; reply: Reply }

export type SupportCommand = { action: 'support'; game: string; version: number; request: SupportRequest }

export type Evidence = {
  line: string
  kind: 'Hold' | 'Refund' | 'Reimbursement' | 'Replacement refund'
  amount?: string
  state: 'Checking' | 'Held' | 'Release pending' | 'Released' | 'Paid' | 'Received' | 'Refund due' | 'No charge'
  booking: string
  calendar: string
  checkedAt?: string
  payment?: string
  fee?: string
  approval?: 'pending' | 'approved' | 'refused' | 'expired'
}

export type SupportEvent = {
  revision: number
  update: Update
  at: string
  evidence: Evidence
}

export type SupportCase = {
  game: string
  venue: string
  version: number
  issue: Issue
  reference: string
  status: 'Submitted' | 'In review' | 'Venue follow-up' | 'Action requested' | 'Closed'
  nextReview?: string
  evidence: Evidence
  history: SupportEvent[]
  replies: Reply[]
}

export type SupportView = {
  venue: boolean
  receipt?: { game: string; version: number; lines: Evidence[] }
  current: string | null
  cases: SupportCase[]
}
