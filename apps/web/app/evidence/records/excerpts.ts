const device = ['fiber-device', 'Verification record'] as const
const recovery = ['fiber-device', 'Interrupted collection and refund'] as const
const prepared = ['fiber-testnet', 'Private testnet results'] as const
const fixed = ['fiber-testnet', 'Fixed price and mixed groups'] as const
const standing = ['standing', 'Live check'] as const
const pool = ['maintenance', 'Testnet record'] as const

export const excerpts = {
  F05: [...device, 'Practice desk prepared nine players. The unfilled game released 77.40 and collected zero.'],
  F19: [...device, 'The browser supplied the tenth 7.20. Of 84.60 held, 72.00 settled and 12.60 released. A subsequent cancellation returned all 72.00.'],
  F04: [...standing, '10 paid shares totalling 72.00 and 16 releases totalling 14.40',
    '36 unique hashes checked at both endpoints, 20 paid ledger entries, 10 starting balances restored and no outstanding locks'],
  F07: [...prepared, 'The ninth player waited without paying. The tenth triggered two 7.20 collections. Eight earlier players each received 1.80. The venue retained 72.00.'],
  F11: [...recovery, 'The first interruption was the third collection. The second was a 1.00 return. After the 60-second job leases expired, both original hashes appeared exactly once in the payment journal.'],
  F26: [...pool, 'The managed wallet audit rechecked 657 booking, release and repayment attempts. Separately, 260 distinct maintenance hashes showed payer Success, receiver Paid and zero fees.'],
  F01: [...prepared, 'The first 7.20 hold cleared without a debit.'],
  F02: [...prepared, 'A separate 7.20 payment settled and 1.80 came back.'],
  F03: [...fixed, 'Eight payments of 9.00, one confirmed booking and eight distinct passes. The captain paid 9.00.',
    'Eight refunds of 9.00. The passes were invalidated. Both endpoints agreed on all 16 hashes.'],
  F06: [...device, 'Eight players paid 9.00 each. The ninth joined at 8.00 and the tenth at 7.20. Earlier players received 8 × 1.00 and 9 × 0.80. Cancellation returned 10 × 7.20.'],
  F12: [...fixed, 'Two captain approvals, ten payments of 7.20, one calendar lease, one confirmation, one recovered-slot attribution and ten distinct passes.',
    'Ten refunds of 7.20. Both endpoints agreed on all 20 hashes.'],
  F10: ['standing', 'Six-week rehearsal', 'The signed skip generated zero attempts. The first run filled the last game. The second had only nine players with insufficient limits for the nine-player split. All ten hold slices released.'],
  F14: [...standing, 'The operator stopped the test worker after revocation. No real pitch was booked. This run demonstrates one managed automatic payment.'],
  F17: ['hosted-rehearsal', 'Testnet record', 'The venue verified the matching preimage and a debit of 1.8018 including the 0.0018 routing fee.',
    'The signed receipt matched the original claim, payment and channel. Spendable balance rose from 50.00 to 51.80.'],
  F20: [...device, 'The browser supplied the tenth 7.20.', 'Browser refused. No payer transfer, invoice cancelled and no charge.'],
  F27: [...pool, 'The first maintenance run discarded the seventh send reply after six verified credits. The restarted process looked up the same hash and finished the original ten credits.'],
  F28: ['maintenance-abandon', 'Testnet record', 'The worker cancelled the booking and released the practice slot. Both endpoints confirmed all three releases by 21:02:10.244. Nothing was collected.',
    'Ten players committed. The worker settled ten 7.20 shares and released 14 unused holds worth 12.60.'],
  F29: ['maintenance-mixed', 'Testnet record', 'Nine managed players each received a 7.20 maintenance credit, totalling 64.80.',
    "P10 received no maintenance credit and the venue retained P10's 7.20."],
  F30: ['maintenance-spare', 'Testnet record', 'Available reverse capacity fell from 23.40 to 16.20, below 18.00.',
    'Both cancelled holds cost zero in fees. The read-only audit selected the spare and left the primary stopped.'],
  F13: [...recovery, 'A separate P10 return remained due while the browser was closed.',
    'The case for that refund could be closed once both wallets confirmed receipt.'],
  F23: [...recovery, 'The Chromium wallet resumed the same identity after reload and excluded a second signing tab. WebKit connected a separate unfunded browser node and recovered its identity.'],
} as const
