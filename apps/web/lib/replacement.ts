export type ReplacementCommand = {
  action: 'requestReplacement' | 'keepPlace' | 'waitForSeat' | 'leaveWaitlist' | 'declineReplacement' | 'acceptReplacement'
  id: string
  version: number
  limit?: string
  weeklyVersion?: number
}

export type ReplacementView = {
  phase: 'available' | 'waiting' | 'offered' | 'funding' | 'funded' | 'recovering' | 'transferred'
  role: 'holder' | 'substitute' | 'candidate' | 'queue' | 'venue' | 'former'
  price: string
  deadline: string
  until?: string
  position?: number
  canRequest: boolean
  canKeep: boolean
  canWait: boolean
  canWithdraw: boolean
  canAccept: boolean
  canDecline: boolean
}
