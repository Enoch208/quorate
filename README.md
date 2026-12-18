<div align="center">

<a href="https://youtu.be/uqhrPgrwUqA"><img src="docs/brand/x/quorate-cover.png" width="100%" alt="Quorate — Book a pitch. Split the cost. Watch the 3 minute 11 second demo." /></a>

**[Watch the demo · 3:11](https://youtu.be/uqhrPgrwUqA)** · **[Play on Fiber testnet](https://live.usequorate.xyz/live)** · **[Check a receipt](https://usequorate.xyz/evidence?recording=B#check-receipt)** · **[Open Quorate](https://usequorate.xyz/)**

</div>

# Quorate

**Book a football pitch with friends without asking the captain to front the money.** The captain shares one link. Each player privately sets the most they can pay. Quorate finds the largest group that can afford an equal split. If more players join after payment, the venue owes each early player the difference. Everyone can track their own refund.

Nine friends can offer **77.40 test CKB** for a pitch that costs **72.00** and still be short a player. Seven can spend 9.00 each. Two can only spend 7.20. A nine-way split costs 8.00, and only seven can cover it. An eight-way split costs 9.00 and still leaves just seven.

**One more player at 7.20 makes the game affordable for all ten.**

[Judge guide](https://usequorate.xyz/evidence#judge-title) · [Why Fiber](#why-fiber) · [Code and recovery](#inside-a-booking) · [Player feedback](#what-ten-testers-taught-us) · [Run locally](#run-locally)

## Be the tenth player

1. [Open live practice](https://live.usequorate.xyz/live) and select **Play a real testnet game**. Wait for nine wallets to confirm their holds. You can use a phone browser without a sign-in or wallet installation.
2. Choose **9.00** and select **Join for up to 9.00 test CKB**. Watch the venue collect 7.20 and release 1.80 unused.
3. The practice booking cancels automatically so you can see a refund. Look under **See my 4 transfers**. You should find one collection, two releases and a new payment of 7.20 back to you. **Final cost is 0.00.**

This moves test CKB over Fiber using ten team wallets and a practice venue. Test CKB has no cash value. We reserved the field in the video separately. Only one practice game runs at a time. If it’s busy or the daily limit has been reached, the recordings below work immediately.

## Verify the demo

**Follow player P01.** Open [A](https://usequorate.xyz/evidence?recording=A#check-receipt), select **Verify recording**, then open **Player balances**. Repeat with [B](https://usequorate.xyz/evidence?recording=B#check-receipt). P01 finishes both games at 7.20. Where did the other 1.80 go?

| Demo chapter | Signed record | P01 paid | Released unused | Received back | Final cost |
|---|---|---:|---:|---:|---:|
| [1:50 · Ten join](https://youtu.be/uqhrPgrwUqA?t=110) | [A](https://usequorate.xyz/evidence?recording=A#check-receipt) | 7.20 | 1.80 | 0.00 | **7.20** |
| [2:00 · Nine fall short](https://youtu.be/uqhrPgrwUqA?t=120) | [A0](https://usequorate.xyz/evidence?recording=A0#check-receipt) | 0.00 | 9.00 | 0.00 | **0.00** |
| [2:25 · Two join late](https://youtu.be/uqhrPgrwUqA?t=145) | [B](https://usequorate.xyz/evidence?recording=B#check-receipt) | 9.00 | 0.00 | 1.80 | **7.20** |

All amounts are in test CKB. In **A**, the 1.80 never left P01’s wallet. Across the team, the venue collected 72.00 and released 12.60. In **A0**, all 23 holds were released and nobody paid. In **B**, eight players had already paid 9.00 each. Two late arrivals paid 14.40 between them. The venue sent eight payments of 1.80 back and kept **86.40 − 14.40 = 72.00**.

The [phone receipt at 2:38](https://youtu.be/uqhrPgrwUqA?t=158) is from a separate practice game. It shows a confirmed payment with a refund still **owed** at the time of filming.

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

**Scope of the evidence.** We ran these three exercises with team wallets on 15 December 2026 and rechecked both ends of every transfer against our ledger on 17 December. The signatures authenticate Quorate’s reports. The offline tools check their integrity and arithmetic. Transfer IDs are redacted aliases. Independent network verification requires access to the original wallets. [How to audit one channel by hand](docs/receipts/README.md#check-one-channel-by-hand)

## Read a player’s receipt

The [booking simulation](https://usequorate.xyz/demo) shows 1.80 released from a 9.00 limit. The [refund simulation](https://usequorate.xyz/demo/returns) follows an earlier player in a second game, first owed 1.80 and then repaid. These browser examples simulate every transfer.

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

The captain can close joining early or let the deadline pass. At closing, the planner tries ten players first, then nine, then eight. Anyone outside the chosen group gets their holds released. Players get a pass once collection is verified and the venue confirms the slot. Staff must block the actual slot on their calendar. [Venue workflow](docs/venue.md)

| Step | What the code does | Start here |
|---|---|---|
| Price | Compare exact shares in integer shannons against private limits. Confirm that new payments cover the full amount owed to earlier players. | [Planner](packages/domain/booking.ts) · [Pricing tests](tests/booking.test.ts) |
| Reserve | Create hold invoices with `new_invoice`, check the terms and initiate each transfer with `send_payment`. | [Invoice checks](apps/web/server/fiber/invoice.ts) · [Fiber adapter](apps/web/server/fiber/index.ts) |
| Decide | Record the chosen roster and settle or cancel each hold with `settle_invoice` or `cancel_invoice`. | [Booking engine](apps/web/server/payments/engine.ts) · [Settlement](apps/web/server/payments/engine-settlement.ts) |
| Recover | Persist attempts in PostgreSQL. On restart, look up the original payment hash with `get_payment` and `get_invoice` before acting again. | [Journal](apps/web/server/payments/journal.ts) · [Worker](apps/web/server/payments/work.ts) |
| Confirm | Track venue decisions, passes and any repayment due after a refusal. | [Calendar](apps/web/server/payments/calendar.ts) · [Admission](apps/web/server/payments/admission.ts) |

**Failure boundary.** Fiber settles each transfer individually. Collection can stop midway. An uncertain result stays pending while the worker checks both wallets. The venue owes a full repayment if it refuses a slot after collection. An offline wallet or insufficient outbound channel capacity can delay that payment.

**Who controls the keys?** Public practice uses team wallets. In [device mode](docs/fiber-device.md#verification-record), the browser runs `@nervosnetwork/fiber-js` and holds the signing keys. In [F19](https://usequorate.xyz/evidence#F19) the tenth player approved 7.20 in the browser alongside nine prepared wallets. A 9.00 limit can require three approvals. Clearing browser storage can lose the keys. Teammates cannot see one another’s limits. The service can.

[Wallet modes](docs/walkthroughs.md#who-controls-the-money) · [Independent reviewer setup](docs/fiber-reviewer.md) · [Testnet operator guide](docs/fiber-testnet.md)

### What we exercised

| Test | Observed outcome |
|---|---|
| [Interrupted collection · F11](https://usequorate.xyz/evidence#F11) | The testnet worker resumed after two interruptions without making a duplicate payment. [Replay 100 local restarts with simulated wallets](docs/verification.md#replay-a-worker-interruption). |
| [Offline refund · F13](https://usequorate.xyz/evidence#F13) | The refund stayed due while the wallet was offline. We still need to test a venue losing and regaining outbound capacity. |
| [Managed pool](docs/maintenance.md#testnet-record) | 27 testnet fixtures included 25 full games, one unfilled game and one late admission. We verified 260 separate payments to restore the test pool. [Recovery checks](docs/maintenance.md#recovery-checks) cover limits and spare capacity. |
| [Weekly bookings](docs/standing.md#six-week-rehearsal) | Two six-week scenarios ran on managed testnet wallets with compressed deadlines. The default app has no standing payment authority. |
| [Routed return](docs/hosted-rehearsal.md) | A separate native signer using `fiber-lsp-sdk` received 1.80 after reconnecting. The venue paid a 0.0018 routing fee. |

See the [scenario-by-scenario evidence](docs/verification.md#evidence-by-scenario) for run IDs, local tests and outstanding work.

## What ten testers taught us

We tried Quorate with **10 people outside the team**. One tester asked how they would know when enough people had voted for the decision to be final. We had to explain it. Players need to distinguish **enough people can afford it**, **joining has closed** and **the venue has confirmed**. Testers also suggested a mobile app.

Our next usability test is one question, asked without coaching. **“Would you leave home for the game now?”** We haven’t measured how many testers completed independent payments or came back for a second booking.

### First venue pilot

We’d start with one Lagos pitch operator and two groups that play weekly. At [Jovis Emirate’s advertised ₦20,000 hourly rate](https://jovisemirate.com/), two dropouts from a team of ten leave a ₦4,000 gap. The captain either covers it or asks the other eight for another ₦500 each. We want to know whether committing at a private limit beats chasing transfers in WhatsApp. [ProPitch](https://propitch.ng/play) is a local alternative for organising a game.

1. **One slot.** Have the operator confirm the calendar hold and ten people approve their own testnet payments. Reconcile every receipt with the venue total. Pay the actual pitch bill once through the venue’s usual method. [Ten independent phone wallets](docs/independent-phones.md) · [Managed trial](docs/field-trial.md)
2. **Three weeks.** Compare captain outlay, reminders, wallet setup dropouts and time to refund against each group’s last WhatsApp booking. Watch for a captain sending the next invitation unprompted.
3. **One paying venue.** Test a 1% fee on confirmed bookings, reversed on cancellation. That would be ₦200 per ₦20,000 booking before support, hosting and channel costs. Willingness to pay and margins are unproven.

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

---

**Team Quorate** · Enoch led engineering. Shafe co-led product, research and outreach. Built for the [Fiber Network Product Hackathon](https://talk.nervos.org/t/show-me-the-use-case-fiber-network-product-hackathon-announcement/11371).
