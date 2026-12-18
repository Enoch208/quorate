<div align="center">

<a href="https://usequorate.xyz/"><img src="docs/brand/x/quorate-cover.png" width="100%" alt="Quorate — Book a pitch. Split the cost." /></a>

**[Try the live game](https://live.usequorate.xyz/live)** · **[Verify a receipt](https://usequorate.xyz/evidence?recording=B#check-receipt)** · **[Judge guide](https://usequorate.xyz/evidence#judge-title)** · **[Open Quorate](https://usequorate.xyz/)**

</div>

# Quorate

**Ten players say yes in the group chat. Eight send money. Who covers the gap?**

Quorate lets friends book a football pitch without asking the captain to pay for everyone upfront. Each player sets a private spending limit. Quorate finds the largest group that can afford an equal split. If no group qualifies, every hold is released without charge. If more people join after payment, the venue pays the difference back to the original players.

## Watch the demo

https://github.com/user-attachments/assets/adfebd78-30da-4a4c-a6a2-e105edcc7e8c

[Full demo on YouTube · 3:11](https://youtu.be/uqhrPgrwUqA) · [Booking at 1:50](https://youtu.be/uqhrPgrwUqA?t=110) · [Refunds at 2:25](https://youtu.be/uqhrPgrwUqA?t=145) · [Phone receipt at 2:38](https://youtu.be/uqhrPgrwUqA?t=158)

**Team Quorate** · Enoch led engineering. Shafe co-led product, research and outreach. Built for the [Fiber Network Product Hackathon](https://talk.nervos.org/t/show-me-the-use-case-fiber-network-product-hackathon-announcement/11371).

[How it works](#how-one-player-changes-the-price) · [Check the numbers](#verify-the-demo) · [Why Fiber](#why-fiber) · [Architecture](#inside-a-booking) · [Recovery tests](#what-happens-when-a-payment-fails) · [Player feedback](#what-ten-testers-taught-us) · [Run locally](#run-locally)

## How one player changes the price

A captain shares the pitch, fee and joining deadline in the group chat. A player can say **“I’m in at 7.20 test CKB”** without telling the rest of the team what they can afford.

In the demo, seven friends can spend 9.00 each and two can spend 7.20 each. Their limits add up to **77.40 test CKB** for a **72.00** pitch. Why can’t they book?

| Players | Equal share | Who can afford it? | Decision |
|---:|---:|---|---|
| 9 | 8.00 | Only seven of the nine | Keep looking |
| 8 | 9.00 | Still only seven | No smaller split works |
| **10** | **7.20** | **All ten, including the new player** | **The group can cover the fee** |

**When is it final?** Joining stays open until the captain closes it or the deadline passes. Quorate then checks the holds, collects the agreed shares and releases unused amounts. Players get a pass only after the venue confirms the slot. If the venue declines after collection, each payer is owed a full refund.

## Be the tenth player

1. [Open live practice](https://live.usequorate.xyz/live) on your phone or laptop. Select **Play a real testnet game** and wait for the first nine wallets to confirm their holds.
2. Choose **9.00**, then **Join for up to 9.00 test CKB**. The tenth wallet reserves 9.00. Watch the venue collect 7.20 and release the unused 1.80.
3. The practice game cancels automatically. Under **See my 4 transfers**, find one collection, two releases and a new payment of 7.20 back to you. Your final cost is **0.00 test CKB**.

The live game uses funded team wallets on Fiber testnet. You can play without an account or wallet installation. Test CKB has no cash value. We reserved the pitch shown in the video separately. The practice calendar cannot book a real slot.

Only one live game runs at a time. If it’s busy or the daily limit has been reached, [check recording B](https://usequorate.xyz/evidence?recording=B#check-receipt) or [try the browser simulation](https://usequorate.xyz/demo).

## Verify the demo

**Where did P01’s 1.80 go?** Open [recording A](https://usequorate.xyz/evidence?recording=A#check-receipt), choose **Verify recording**, then open **Player balances**. Find P01 and repeat with [recording B](https://usequorate.xyz/evidence?recording=B#check-receipt). The final cost is identical. The money took two different paths.

| P01 · test CKB | Paid | Released | Repaid | Final cost |
|---|---:|---:|---:|---:|
| [A · Ten join](https://usequorate.xyz/evidence?recording=A#check-receipt) | 7.20 | 1.80 | 0.00 | **7.20** |
| [A0 · Nine fall short](https://usequorate.xyz/evidence?recording=A0#check-receipt) | 0.00 | 9.00 | 0.00 | **0.00** |
| [B · Two join late](https://usequorate.xyz/evidence?recording=B#check-receipt) | 9.00 | 0.00 | 1.80 | **7.20** |

- **A · Released.** The 1.80 never left P01’s wallet. Across all ten players, the venue collected 72.00 and released 12.60 in unused holds.
- **A0 · Unfilled.** All 23 holds were released. Nobody paid. [Watch the decision at 2:00](https://youtu.be/uqhrPgrwUqA?t=120).
- **B · Refunded.** Eight players had already paid 9.00 each. Two late arrivals paid another 14.40 between them. The venue sent eight payments of 1.80 back and kept **86.40 − 14.40 = 72.00**.

The phone receipt at 2:38 comes from a separate practice game. The payment had completed and the refund was still **owed** when we filmed it.

<details>
<summary><strong>Audit all 81 transfers against 70 balance snapshots offline</strong></summary>

From this checkout, run the following with Node.js 24, Python 3.10+ and `unzip`. Both checks use standard libraries. You can also [download the same archive](https://usequorate.xyz/evidence-data/Quorate-check.zip) and inspect the CSVs.

```sh
(
  review=$(mktemp -d)
  unzip -q apps/web/public/evidence-data/Quorate-check.zip -d "$review" &&
  cd "$review/Quorate-check" &&
  node verify.mjs && python3 -I check.py
)
```

```text
Run   Legs    Collected    Released      Repaid    Venue net
A0      23         0.00       77.40        0.00         0.00
A       24        72.00       12.60        0.00        72.00
B       34        86.40        0.00       14.40        72.00
PASS   81 transfers reconciled to 70 recorded balance snapshots.
```

For a spot check in `observations.csv`, look at P01’s final rows. In A, T036 and T037 show `Failed` at the payer and `Cancelled` at the venue. The paired result and unchanged funds show that the holds were released. In B, T027 goes from the venue to P01 and ends in `Success` and `Paid`. That is the 1.80 repayment.

</details>

We ran these three exercises with team wallets on 15 December 2026 and rechecked both ends of every transfer against our ledger on 17 December. The signatures authenticate Quorate’s reports. The offline tools check their integrity and arithmetic. Transfer IDs are redacted aliases. Independent network verification requires access to the original wallets. [How to audit one channel by hand](docs/receipts/README.md#check-one-channel-by-hand)

## What the player sees

The first screen shows a [simulated booking](https://usequorate.xyz/demo) with 1.80 released from a 9.00 limit. The next two follow one player in a [separate refund simulation](https://usequorate.xyz/demo/returns), first owed 1.80 and then repaid.

<p align="center">
  <img src="docs/brand/receipts/released.png" width="32%" alt="Booking simulation. 7.20 collected and 1.80 released unused." />
  <img src="docs/brand/receipts/owed.png" width="32%" alt="Refund simulation. After two late arrivals the venue owes this player 1.80." />
  <img src="docs/brand/receipts/received.png" width="32%" alt="The same player after receiving the simulated 1.80 repayment. Final cost 7.20." />
</p>

[Captain a game](https://usequorate.xyz/games/new) · [Open the dashboard](https://usequorate.xyz/dashboard) · [Try two browser profiles, late arrivals and CSV exports](docs/walkthroughs.md#organise-a-shared-game)

## Why Fiber

A player can commit at the ten-person price while only nine people are interested. [Fiber](https://github.com/nervosnetwork/fiber) lets us hold that commitment conditionally and send money in either direction over channels funded on CKB. The recorded games used direct player-to-venue channels. Transfer fees were zero on those routes. Opening and funding costs are separate.

A 9.00 limit authorises **three separate hold invoices**. Each one covers the next step in price. When joining closes, Quorate chooses the largest eligible roster. For a player on that roster, the venue settles exactly the invoices needed for their share.

| Eligible group | 7.20 invoice | 0.80 invoice | 1.00 invoice | Paid |
|---|---|---|---|---:|
| Ten | Settle | Cancel | Cancel | 7.20 |
| Nine | Settle | Settle | Cancel | 8.00 |
| Eight | Settle | Settle | Settle | 9.00 |
| No group qualifies | Cancel | Cancel | Cancel | 0.00 |

If the venue has already collected, a lower price creates a debt. The venue sends each earlier player a new Fiber payment in the reverse direction. The receipt stays **Owed to you** until both wallets confirm the transfer.

A venue can also [authorise a card and capture less](https://docs.stripe.com/payments/place-a-hold-on-a-payment-method), then [issue a partial refund](https://docs.stripe.com/refunds) if the price falls later. Fiber lets the group reuse the same funded channels for holds and repayments. The trade-off is the time and liquidity needed to open those channels.

## Inside a booking

The [public practice service](apps/web/server/payments/judge.ts) coordinates the team wallets. The web app submits a limit. Only the payment worker talks to the nodes for settlement.

```mermaid
flowchart TD
    U["Player in a browser"] -->|Private limit| G["Booking engine"]
    G -->|Decisions and attempts| J[("PostgreSQL journal")]
    J <-->|Resume and reconcile| W["Payment worker"]
    W <-->|Fiber RPC| V["Venue wallet"]
    W <-->|Fiber RPC| P["Player wallet"]
    P -->|Hold and settle| V
    V -->|Repay after collection| P
```

For the 72.00 pitch, the planner tries ten players first, then nine, then eight. It skips any group size without enough eligible players. Everyone outside the selected group gets their holds released. Staff record the real calendar decision in the [venue desk](docs/venue.md).

| Step | What the code does | Start here |
|---|---|---|
| Price | Compare exact shares in integer shannons against private limits. Confirm that new payments cover the full amount owed to earlier players. | [Planner](packages/domain/booking.ts) · [Pricing tests](tests/booking.test.ts) |
| Reserve | Create hold invoices with `new_invoice`, check the terms and initiate each transfer with `send_payment`. | [Invoice checks](apps/web/server/fiber/invoice.ts) · [Fiber adapter](apps/web/server/fiber/index.ts) |
| Decide | Record the chosen roster and settle or cancel each hold with `settle_invoice` or `cancel_invoice`. | [Booking engine](apps/web/server/payments/engine.ts) · [Settlement](apps/web/server/payments/engine-settlement.ts) |
| Recover | Persist attempts in PostgreSQL. On restart, look up the original payment hash with `get_payment` and `get_invoice` before acting again. | [Journal](apps/web/server/payments/journal.ts) · [Worker](apps/web/server/payments/work.ts) |
| Confirm | Track venue decisions, passes and any repayment due after a refusal. | [Calendar](apps/web/server/payments/calendar.ts) · [Admission](apps/web/server/payments/admission.ts) |

### Who controls the wallets?

- **Public practice.** Quorate runs the venue and ten funded wallets. A visitor chooses the tenth player’s limit. The practice worker automatically requests refunds after cancellation.
- **Independent signing.** In [device mode](docs/fiber-device.md#verification-record) the browser runs `@nervosnetwork/fiber-js` and holds the signing keys. In [F19](https://usequorate.xyz/evidence#F19) the tenth player approved one 7.20 hold. A 9.00 limit can require three approvals. Clearing browser storage risks losing those keys.
- **Privacy.** The service sees each limit to calculate the split. Other players see the offer and their own receipt. Private access links and wallet keys stay out of the shared invitation.

[Wallet modes](docs/walkthroughs.md#who-controls-the-money) · [Independent reviewer setup](docs/fiber-reviewer.md) · [Testnet operator guide](docs/fiber-testnet.md)

### What happens when a payment fails

Fiber settles transfers one at a time. A game can stop halfway through collection. Quorate keeps the original payment hash and checks both wallets before advancing. When the evidence is incomplete, the receipt stays pending and a second claim is blocked.

| Scenario | What we observed |
|---|---|
| [Worker stopped twice · F11](docs/fiber-device.md#interrupted-collection-and-refund) | The testnet worker stopped after a collection and again after a refund, before saving either result. It recovered both original payments exactly once. [Inspect the testnet result](https://usequorate.xyz/evidence#F11). |
| [Player disconnected · F13](https://usequorate.xyz/evidence#F13) | A refund stayed due while the player was offline. Both wallets confirmed receipt after reconnection. We still need a live test of a venue losing and regaining outbound capacity. |
| [Venue decision uncertain](docs/venue.md#record-the-venues-decision) | The operator workflow keeps the slot under review until staff check the original calendar entry. Players receive passes once staff confirm the booking. A verified refusal creates repayment claims. |

### What we tested on Fiber

| Testnet exercise | Evidence |
|---|---|
| [Independent browser wallet](docs/fiber-device.md#verification-record) | Five practice runs covered 133 transfer attempts. Player ten approved a payment in one game and refused a request in another using a browser wallet. The team prepared the other nine wallets. |
| [Repeated bookings](docs/maintenance.md#testnet-record) | 27 fixtures included 25 full games, one unfilled game and one late admission. We checked 657 booking, release and repayment attempts. An additional 260 payments restored the test pool. |
| [Weekly bookings](docs/standing.md#six-week-rehearsal) | Two six-week scenarios used managed wallets and compressed deadlines. The default app has no standing authority to pay. |
| [Routed return](docs/hosted-rehearsal.md) | A native signer using `fiber-lsp-sdk` came back online and received 1.80. The venue paid a 0.0018 routing fee. |

These are controlled exercises. Some cover the same games. The [verification guide](docs/verification.md#evidence-by-scenario) identifies each recorded run, simulated case and remaining gap. [Replay 100 local interruptions with simulated wallets](docs/verification.md#replay-a-worker-interruption) · [Inspect the pool recovery results](docs/maintenance.md#recovery-checks)

## What ten testers taught us

We tried Quorate with **10 people outside the team**. One asked how they would know when enough people had voted for the decision to be final. We had to explain that a group can afford the game while the invitation is still open and the venue has yet to confirm.

That gives us a concrete usability test. Show a first-time player the receipt at each stage and ask **“Would you leave home for the game now?”** Only a confirmed booking should get a yes.

Testers also asked for a mobile app. We haven’t yet measured how many people complete independent wallet setup, pay without help or return to book again.

## Who would pay for Quorate?

We’d start with **weekly five-a-side groups in Lagos**. Their headcount changes, but they already have a group chat and often return to the same pitch. At [Jovis Emirate’s advertised ₦20,000 hourly rate](https://jovisemirate.com/), two dropouts leave a captain ₦4,000 short. The other eight must each find another ₦500 or someone covers the difference.

[ProPitch](https://propitch.ng/play) already lets a host organise a game by link. Quorate focuses on the player who can only afford to commit if all ten show up. That player can join early at a fixed maximum. A captain can see whether the game is affordable without asking teammates to publish their budgets.

### The first venue pilot

| Milestone | What would count as progress |
|---|---|
| One venue, two captains | An operator blocks a real slot. Ten players approve their own limits on their phones. Every receipt reconciles with the venue total. The group pays the real bill once through the venue’s usual method. |
| Three weekly games | Compare each captain’s upfront spend, reminders and time to clear refunds against their last WhatsApp booking. Count players who abandon wallet setup. Watch for a captain sharing next week’s invitation unprompted. |
| A paid repeat | Ask the operator to pay 1% of a confirmed booking, reversed on cancellation. A ₦20,000 booking would earn ₦200 before hosting, support and channel costs. We have yet to validate willingness to pay or margins. |

[Ten independent phone wallets](docs/independent-phones.md) · [Managed field trial](docs/field-trial.md) · [Venue checklist](docs/venue.md)

## Run locally

Use Node.js 24 and pnpm 10.33.0. The Next.js, React and TypeScript app starts with simulated payments. Shared games use a local SQLite database. The separate testnet service uses PostgreSQL and Fiber Network Node 0.11.0-rc2.

```sh
git clone https://github.com/Enoch208/quorate.git
cd quorate
pnpm install --frozen-lockfile
pnpm dev
```

Open [localhost:5240](http://localhost:5240/) or [create a game](http://localhost:5240/games/new). For a zero-install walkthrough, open [examples.html](examples.html) from your checkout. It includes a group class that uses the same pricing rules.

### Reproduce the split without installing dependencies

Run this from the repository root with Node.js 24.

```sh
node --input-type=module <<'JS'
import { display, waiting, join, paidGame } from './packages/domain/booking.ts'

console.log(waiting.match, display(waiting.reserved)) // undefined 77.40
const ten = join(720_000_000n) // 7.20 test CKB in shannons
console.log(ten.match.size, display(ten.match.share), display(ten.released)) // 10 7.20 12.60
console.log(display(paidGame.credit), display(paidGame.returned)) // 1.80 14.40
JS
```

### Run the review suite

In a clean checkout, use Bash and PostgreSQL with `initdb`, `pg_ctl` and `btree_gist` available. Run as a regular user. The [review script](scripts/review.sh) installs locked dependencies, checks types and lint, runs unit and payment tests with simulated wallets, and builds the app. It creates a temporary database and disables live payments.

```sh
bash scripts/review.sh
```

On 18 December 2026 a clean local review passed **153 unit tests and 145 payment integration tests** and produced a production build. The live testnet results are [documented separately](docs/verification.md#evidence-by-scenario).

[Browser tests](docs/walkthroughs.md#verify-locally) · [Design rules](DESIGN.md) · [C++ artwork and motion](docs/walkthroughs.md#rebuild-the-artwork) · [All walkthroughs](docs/walkthroughs.md)
