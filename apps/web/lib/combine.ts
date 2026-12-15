export type GroupSize = 'six' | 'four'
export type CombineOperation = 'start' | 'lead' | GroupSize | 'withdraw' | 'approve' | 'decline'
export type CombineCommand = { action: 'combine'; game: string; version: number; operation: CombineOperation }

type Group = { id: string; captain: string; members: string[]; approved: boolean }
export type CombineRecord = {
  six: Group
  four?: Group
  fixture: string
  recoveredAt?: string
  declined?: boolean
}

export type CombineView = {
  phase: 'available' | 'forming' | 'voting' | 'approved' | 'declined' | 'closed' | 'booked'
  six: number
  four: number
  approvals: number
  price: string
  side?: GroupSize
  captain: boolean
  operations: CombineOperation[]
  recovered: boolean
  funding: boolean
}
