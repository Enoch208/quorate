import type { excerpts } from './records/excerpts'

export type Scenario = {
  id: keyof typeof excerpts
  title: string
  result: string
  figure?: [label: string, value: `${number}.${number}` | number]
  digests?: [label: string, digest: string][]
  local?: string
  missing?: string
}

type Group = {
  title: string
  partial?: true
  scenarios: Scenario[]
}

export const session = {
  date: '15 December 2026',
  isoDate: '2026-12-15',
  introduction: 'The demos on this site are simulations. These records come from private Fiber testnet runs. Test CKB has no cash value.',
  disclosure: 'Our team ran the venue and prepared wallets on FNN v0.11.0-rc2. Some runs used a browser wallet. No real pitch was booked.',
}

const browserBooking = 'ba9fa721712c'
const weeklyBooking = 'bdf5720bf5eb'
const interrupted = 'd57e79a959ef'

export const groups: Group[] = [
  {
    title: 'Booking and recovery',
    scenarios: [
      {
        id: 'F05', title: 'Nine players cannot afford the split',
        result: 'The game fell through. All holds were released and nothing was collected.',
        figure: ['Released', '77.40'], digests: [['Run', 'de88dda39275']],
        local: 'The replay counted 23 releases.',
      },
      {
        id: 'F19', title: 'The tenth player books the pitch at 7.20',
        result: 'Seven players set a limit of 9 and three chose 7.20. The tenth player (P10) approved the last share in the browser. Of 24 holds worth 84.60, ten settled and 14 released 12.60. Cancelling the practice booking returned 72.00.',
        figure: ['Collected', '72.00'], digests: [['Run', browserBooking]],
      },
      {
        id: 'F04', title: 'Eight limits of 9 and two of 7.20',
        result: 'The group reserved 86.40 across 26 holds. Ten shares settled and 16 unused holds released 14.40. After cancellation, ten refunds restored the original balances. Both sides verified all 36 hashes.',
        figure: ['Collected', '72.00'], digests: [['Run', weeklyBooking]],
      },
      {
        id: 'F07', title: 'Two later players join together',
        result: 'The ninth player waited without paying. When the tenth joined, both paid 7.20. The venue collected 86.40. Eight returns of 1.80 left the venue with 72.00.',
        figure: ['Refund per earlier player', '1.80'],
      },
      {
        id: 'F11', title: 'Restart during collection and refund',
        result: 'The worker stopped before recording the third collection and again before recording a 1.00 refund. On restart it reused the original hashes. Each appeared exactly once.',
        figure: ['Restarts', 2], digests: [['Run', interrupted]],
      },
      {
        id: 'F26', title: '27 live maintenance fixtures',
        result: 'Each of 25 full games collected 72.00 and released 12.60. One unfilled game released 77.40. A game with two late players collected 86.40 and paid eight returns of 1.80. Both sides verified the maintenance credits. These restored team balances separately from player refunds.',
        figure: ['Maintenance credits', 260],
      },
    ],
  },
  {
    title: 'Holds and group bookings',
    scenarios: [
      {
        id: 'F01', title: 'Cancel a single hold',
        result: 'Both wallets confirmed cancellation against the original hash. Neither balance changed.',
        figure: ['Released', '7.20'],
      },
      {
        id: 'F02', title: 'Collect a single hold',
        result: 'A separate payment settled. The payer then received 1.80 back.',
        figure: ['Collected', '7.20'],
      },
      {
        id: 'F03', title: 'Eight players book for 72',
        result: 'Eight payments secured one booking and eight passes. Cancellation invalidated the passes and returned 9.00 to each player. Both sides verified all 16 payment and refund hashes.',
        figure: ['Paid per player', '9.00'], digests: [['Run', 'eb9dcf4245df']],
      },
      {
        id: 'F06', title: 'The ninth and tenth players join separately',
        result: 'Eight players paid 9.00 each. The ninth paid 8.00 and the tenth paid 7.20. Of 87.20 collected, 17 returns totalled 15.20. Cancellation returned the remaining balance.',
        figure: ['Kept before cancellation', '72.00'], digests: [['Run', interrupted]],
      },
      {
        id: 'F12', title: 'Groups of six and four combine',
        result: 'Both captains approved. Ten payments of 7.20 secured one recovered slot and ten passes. Cancellation returned 7.20 to each player. Both sides verified all 20 hashes.',
        figure: ['Refunds', 10], digests: [['Run', '63e513699340']],
      },
    ],
  },
  {
    title: 'Wallets and weekly plans',
    scenarios: [
      {
        id: 'F10', title: 'Six weekly games',
        result: 'With the browser closed, the worker placed one hold for P02 under a signed 7.20 limit. Two accelerated six-week runs verified gross payments of 22.40 and 15.20 before refunds. The last game in the second run fell short by one player. All ten holds were released.',
        figure: ['Six-week runs', 2], digests: [['Single booking', weeklyBooking]],
      },
      {
        id: 'F14', title: 'Revoke a weekly plan',
        result: 'The owner revoked the plan after one delegated week.',
        figure: ['Automatic payments', 1], digests: [['Run', weeklyBooking]],
        local: 'The system rejected a replay of an old approval.',
      },
      {
        id: 'F17', title: 'A hosted wallet reconnects',
        result: 'The venue paid once while the native signer was offline. The debit of 1.8018 included a 0.0018 routing fee. The receiver gained 1.80 after reconnecting. Restarting the signer reproduced the same signed receipt.',
        figure: ['Received', '1.80'],
      },
      {
        id: 'F20', title: 'An independent tenth player approves or refuses',
        result: 'P10 approved a 7.20 payment in the browser. Refusing a separate request cancelled the invoice without a charge. The paired desktop browser recovered the same identity.',
        figure: ['Approved', '7.20'], digests: [['Approval', browserBooking], ['Refusal', 'cff299ddf896']],
        missing: 'Physical phone signing remains unverified.',
      },
    ],
  },
  {
    title: 'Pool maintenance',
    scenarios: [
      {
        id: 'F27', title: 'The seventh maintenance reply is lost',
        result: 'After six verified credits, the worker lost the seventh reply. On restart it checked the original hash and finished the ten credits. Two further attempts found no work.',
        figure: ['Verified credits', 10],
      },
      {
        id: 'F28', title: 'Players leave before or after commitment',
        result: 'At the real deadline, three pending holds worth 9.00 were released without charge. The committed booking settled ten shares of 7.20. Replays preserved all 37 hashes.',
        figure: ['Committed booking', '72.00'],
        digests: [['Pending digest', 'bbc23bd11b4a'], ['Committed digest', 'cac01a1f4a66']],
        local: 'During 48 simulated hours of inactivity, no booking hold or invoice appeared.',
      },
      {
        id: 'F29', title: 'An independent payer gets no maintenance credit',
        result: 'Nine managed wallets each received 7.20. The venue kept P10’s separate 7.20. Three signed grants with an invalid destination, chain or expiry failed before dispatch.',
        figure: ['Total credited', '64.80'], digests: [['Credit digest', '01fb77de8ec0']],
      },
      {
        id: 'F30', title: 'A spare replaces the exhausted pool',
        result: 'The daily limit of 1,872.00 blocked further work after 26 resets. A 7.20 hold cut the spare’s reverse capacity from 23.40 to 16.20. The spare stayed queued until both holds were released and a fresh channel check passed.',
        figure: ['Reverse capacity left', '16.20'],
      },
    ],
  },
  {
    title: 'Partial checks', partial: true,
    scenarios: [
      {
        id: 'F13', title: 'An offline player claims a refund',
        result: 'On testnet, P10’s refund stayed due while the browser was closed. Both wallets confirmed receipt after reconnection.',
        digests: [['Run', interrupted]], local: 'A refused payment left the amount due.',
        missing: 'We have yet to test a venue losing and regaining the channel capacity to send a refund on testnet.',
      },
      {
        id: 'F23', title: 'A browser wallet loses its connection',
        result: 'On testnet, the browser reconnected with the same keys. The audit still matched after a cold restart.',
        digests: [['Run', interrupted]], local: 'The wallet test simulated a lost reply.',
        missing: 'A connection loss during signing on a physical phone remains unverified.',
      },
    ],
  },
]
