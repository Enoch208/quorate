export const admissionReasons = ['No phone', 'Unreadable pass', 'Network outage'] as const
export type AdmissionReason = typeof admissionReasons[number]
export type ProvisionalCheck = { method: 'provisional'; seat: string; at: string; reason: 'Network outage' }
export type AdmissionCommand = {
  action: 'attendance'
  game: string
  request:
    | { method: 'scan'; code: string }
    | { method: 'manual'; seat: string; reason: AdmissionReason }
    | ProvisionalCheck
}

export type AdmissionResult = { player: string; checkedAt: string; duplicate: boolean }
export type AdmissionRow = { player: string; seat: string; checkedAt: string | null }
export type VenueAdmission = {
  role: 'venue'
  open: boolean
  roster: AdmissionRow[]
  result?: AdmissionResult
}
export type AdmissionView =
  | VenueAdmission
  | { role: 'player'; player: string; checkedAt: string | null; pass?: { code: string; expiresAt: string } }
