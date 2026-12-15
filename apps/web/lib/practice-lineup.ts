export type PracticeLineupCommand = {
  action: 'practiceLineup'
  game: string
  version: number
  approval: string
  accepted: true
}

export type PracticeLineupView = {
  groups: { accounts: string[]; limit: string; total: string }[]
  maximum: string
  share: string
  expiresAt: string
  approval: string
}
