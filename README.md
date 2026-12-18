# Quorate

**Can we play tonight at a price everyone can afford?**

Each player sets a private limit. Quorate finds the largest group that can afford an equal share of the pitch fee. The captain pays nothing upfront. If more players join after payment, everyone’s share falls. Your receipt shows **Owed to you** until the venue pays you back.

**[usequorate.xyz](https://usequorate.xyz/)** · [Watch the demo (3:11)](https://youtu.be/uqhrPgrwUqA) · [Play on Fiber testnet](https://live.usequorate.xyz/live) · [Three-minute judge guide](https://usequorate.xyz/evidence#judge-title)

**Team** · Quorate — Enoch and Shafe

## Be the tenth player

Nine people want to play. The pitch costs 72.00 test CKB. At 8.00 each, two players can’t afford it. With you, the price drops to 7.20 for everyone.

1. [Start a practice game](https://live.usequorate.xyz/live) and choose **Play a real testnet game**. We run the venue and all ten wallets. You don’t need a wallet or a sign-in.
2. Wait for the first nine wallets to confirm their holds. Choose **9.00** and select **Join for up to 9.00 test CKB**. The tenth wallet reserves 7.20, 0.80 and 1.00 test CKB in three separate holds.
3. On the completed receipt, look under **See my 4 transfers**. The venue collects 7.20 and releases the other two holds without charge. We then cancel the practice booking so you can see the venue send 7.20 back as a separate payment.

Only one live game runs at a time. If it’s busy, [check the eight refunds in recording B](https://usequorate.xyz/evidence?recording=B#check-receipt). Select **Verify recording** to check the signature and wallet balances.

## Try the simulation

Choose **Try as a player** or [**Captain a game**](https://usequorate.xyz/games/new). The simulation uses no wallets and reserves no pitch.

1. On the [home page](https://usequorate.xyz/), choose **See the split**. Switch from **9 interested** to **10 with you** to see the price fall.
2. In the [booking demo](https://usequorate.xyz/demo), choose **See what happens without me**. Nobody pays. Select **Try joining** and join at 7.20 test CKB. Check the receipt.
3. In the [refund demo](https://usequorate.xyz/demo/returns), add two players to a separate paid game. You’re owed 1.80 test CKB. Choose **Simulate all eight refunds** to see the money arrive.
4. Return to either walkthrough in the same tab to see your progress. Only shared games appear in dashboard totals.

## Verify the demo

The [judge guide](https://usequorate.xyz/evidence#judge-title) links to the live game and recorded Fiber testnet runs. These three signed recordings match the examples in the video. Amounts are in test CKB.

| In the video | Signed recording | What to check |
|---|---|---|
| [1:50](https://youtu.be/uqhrPgrwUqA?t=110) | [A · Booked](https://usequorate.xyz/evidence?recording=A#check-receipt) | Ten players paid 7.20 each. The venue collected 72.00 and released 12.60 in unused holds. |
| [2:00](https://youtu.be/uqhrPgrwUqA?t=120) | [A0 · Unfilled](https://usequorate.xyz/evidence?recording=A0#check-receipt) | The venue released all 23 holds. Nobody paid. |
| [2:25](https://youtu.be/uqhrPgrwUqA?t=145) | [B · Late arrivals](https://usequorate.xyz/evidence?recording=B#check-receipt) | Eight players received 1.80 each. The venue kept 72.00. |

Each check verifies one signature and reconciles the balances in that recording without contacting a wallet. On 17 December 2026, we checked all 81 transfers against both wallets and the booking ledger. Your own practice receipt stays on the live site.

[Download the signed records (ZIP)](https://usequorate.xyz/evidence-data/Quorate-check.zip) · [Run the checks offline](docs/receipts/README.md)

### Further testnet results

The [verification guide](docs/verification.md) lists the supporting tests and run IDs.

1. [F05](https://usequorate.xyz/evidence#F05) released 77.40 without charging anyone.
2. [F19](https://usequorate.xyz/evidence#F19) collected ten shares and cancelled 14 unused holds.
3. [F07](https://usequorate.xyz/evidence#F07) paid 1.80 back to each of eight earlier players.
4. [F11](https://usequorate.xyz/evidence#F11) recovered from two worker interruptions without duplicate payments. [Replay three local failure cases](docs/verification.md#replay-a-worker-interruption) and inspect all 100 restarts with simulated wallets.
5. [F13](https://usequorate.xyz/evidence#F13) kept a refund due while the wallet was offline. The team has yet to test a venue losing and regaining the channel capacity to pay.

For a live practice review, the operator can [prepare a separate wallet invitation](docs/fiber-reviewer.md). The reviewer controls the tenth wallet and approves each payment in their browser.

## Why Fiber?

[Fiber Network](https://github.com/nervosnetwork/fiber) runs on CKB. Its payment channels let players and venues send money both ways over the same connection each week.

A limit can cover several possible prices. Each part is a conditional payment. The venue collects only the parts needed for the final share and cancels the rest without charge.

| Players sharing 72.00 test CKB | 7.20 hold | 0.80 hold | 1.00 hold | Total paid from a 9.00 limit |
|---|---|---|---|---:|
| Ten | Collected | Cancelled | Cancelled | 7.20 |
| Nine | Collected | Collected | Cancelled | 8.00 |
| Eight | Collected | Collected | Collected | 9.00 |

In [F19](docs/fiber-device.md#verification-record), seven players had three holds each. Three had one each. This made 24 holds for ten people. The tenth player approved one 7.20 hold with keys in their browser. A 9.00 limit can require three approvals.

If the group falls short before collection, every hold is released without charge. If the venue refuses after collection, it owes each player the full amount collected from them. A refund is a new payment. In [F07](docs/fiber-testnet.md#private-testnet-results), the venue paid each earlier player 1.80 after the share fell from 9.00 to 7.20.

In a shared simulation, each player can choose **Simulate receiving** on their receipt. The captain can also simulate all refunds. In public live practice, the worker claims each refund automatically for the team wallets.

On private Fiber testnet, open your receipt, choose **Claim** and confirm **Request**. Keep your wallet online. If it disconnects, reconnect and refresh the receipt. Check for **Received**. Quorate verifies payment at both wallets. The venue pays each wallet directly.

With a [card pre-authorisation](https://docs.stripe.com/payments/place-a-hold-on-a-payment-method), a venue can also hold funds, capture a smaller amount and release the rest. Releasing a hold cannot return money already collected. The venue can issue a [partial card refund](https://docs.stripe.com/refunds). On Fiber, the return is a new payment in the other direction.

The first Fiber booking needs a funded wallet. Setting one up takes longer than a card checkout.

## What runs where?

The homepage offers a simulation. [Live practice](https://live.usequorate.xyz/live) moves test CKB over Fiber using team wallets and a practice calendar. Test CKB has no cash value. We reserved the field shown in the video separately. The practice game cannot reserve a real pitch.

| What you can check here | Status |
|---|---|
| Football and group class | Interactive local examples using the same price and repayment functions |
| Captain and player dashboard | Play through a shared booking with separate browser profiles or sample players |
| Demo venue, holds, receipts and refunds | The hosted site simulates bookings and payments in test CKB with zero fees. |
| Public live practice | One real Fiber testnet game at a time. Check the collection, releases and separate refunds on the live receipt. |
| Private Fiber testnet workspace | Disabled by default. Five [private practice runs](docs/fiber-device.md#verification-record) covered 133 attempts with a browser-controlled P10 wallet. The phone receipt at 2:38 comes from a separate practice game. It shows a confirmed payment and a refund still owed at capture. |
| Recovery and receipts | Verified two worker restarts and an offline refund on testnet. Players can report a receipt line and follow the venue’s response in their private inbox. |
| Weekly plans | [Both six-week outcomes](docs/standing.md#six-week-rehearsal) verified on Fiber testnet with managed test wallets and compressed booking windows. Phone payments require separate approval. |
| Hosted wallet | [One routed return](docs/hosted-rehearsal.md) reached a native signer after reconnect. The receiver gained 1.80 test CKB. |
| Test pool maintenance | [27 live fixtures](docs/maintenance.md#testnet-record) including 25 full games, one unfilled game and one late admission. All 260 maintenance credits verified. [Recovery checks](docs/maintenance.md#recovery-checks) covered real deadlines, an independent payer, daily limits and a restored spare. |

**Start over** resets the selected walkthrough. Publishing a shared game saves it on the server so other browsers can join. An unpublished draft stays in the current tab.

## Run the web demo locally

To run it locally, use Node.js 24 and pnpm 10.33.0 from the repository root, then open [localhost:5240](http://localhost:5240/).

```sh
pnpm install --frozen-lockfile
pnpm dev
```

## Organise a shared game

Open the [hosted dashboard](https://usequorate.xyz/dashboard) or your [local dashboard](http://localhost:5240/dashboard). **My games** lists your fixtures. **Receipts** shows your own holds and payments. **Refunds** separates money owed from money received. The Riverside example on the overview is separate from your totals.

1. Choose **New game**, set the pitch fee and kick-off in London time, then review and publish the invitation. Use nine sample players for a one-player finish, eight for late arrivals or an empty group for your own team.
2. Copy the link. Open it in a second browser profile on the same server. Choose a limit. Until the captain closes the invitation or the deadline passes, you can edit it or leave.
3. In the original browser, choose **Close now** and check the proposed split. With eight sample players and a ninth at 7.20, a nine-way split costs 8.00. Only eight can cover it. Those eight can book at 9.00 each. The ninth gets no place and pays nothing if joining closes now. Each player can open their receipt and export a CSV. Players with a place can also download a demo calendar event.
4. In a separate game, book eight players at 9.00 each. The ninth joins at 8.00. The tenth joins at 7.20. On the ninth player’s receipt, check **Owed to you**, choose **Simulate receiving 0.80 test CKB** and check **Received back**. The captain can choose **Simulate all refunds**. After 15.20 in refunds, the venue keeps 72.00 of the 87.20 collected.
5. **Play again** prepares the next weekly game with a fresh invitation and empty roster. Review the new date and fee before publishing.

This demo uses a browser cookie for identity and a writable SQLite database at `apps/web/.data/games.sqlite`. Clearing the cookie removes access to that profile. Visitors need to reach the same server. A localhost link only works on the host computer. Active pages refresh every five seconds. Deadlines are applied on the next request for that game. No venue is contacted and no funds move.

## Try the offline examples

Open the [example page](./examples.html) in any current browser. It runs entirely on your device: no install, account, network connection or test tokens. All amounts are illustrative test CKB.

1. **Football.** Nine friends want a pitch costing 72. Only seven can pay 8. Join at 7.20 and all ten can play. The unused 12.60 of their combined limits is released without charge.
2. **Paid game.** Try a separate booking where eight have already paid 9 each. Admit two more at 7.20 and simulate eight payments back. The venue collects 86.40 in total, sends back 14.40 and keeps 72.
3. **Group class.** Join as the fifth student at 12. Add Mo at 10 and simulate five payments of 2 back. Jo’s final cost is 10 and the tutor keeps 60.

Open **How the split works** to check the arithmetic. **Start over** resets the current example.

## Who controls the money?

In the [private Fiber testnet workspace](docs/fiber-testnet.md), each tester connects with a private access code. The prepared profile uses team-operated wallets. In the interactive profile, P10 signs each decision in a [separate wallet](apps/web/server/signer/README.md). Its local Fiber node holds the channel keys. The other nine players use prepared wallets.

The venue can offer a slot in the [operator console](docs/fiber-testnet.md#venue-console). Staff block the field on their own calendars and record the reference before anyone can join. A cancellation after collection creates a repayment claim for each affected player. The practice calendar is separate and never books a pitch.

In [device wallet mode](docs/fiber-device.md), the browser generates the P10 signing keys, opens its own channel and signs the transfer. A second tab can pass an invoice to the wallet. Only the wallet tab can approve the payment. The other nine accounts and the optional substitute are team-operated.

For a [private phone invitation](docs/fiber-testnet.md#phone-invitations), P10 opens an HTTPS link and signs approvals in a separate browser tab. The captain and venue stay on the Mac. The phone holds an approval key and the funded Mac node holds the Fiber channel keys.

The [operator guide](docs/fiber-testnet.md) covers the disabled default, private configuration, two-way payment checks, and recovery. The worker only records a completed transfer after checking both wallets. Testnet data stays separate from demo bookings.

The [weekly auto-join guide](docs/standing.md) covers the separate managed test wallet, browser enrolment, limits and revocation. The default app has no standing payment authority.

## Verify locally

For an isolated checkout, run `bash scripts/review.sh`. The [reviewer checks](docs/verification.md) list prerequisites and evidence for each PRD scenario.

```sh
pnpm typecheck && pnpm lint && pnpm test && pnpm build
pnpm test:payments
pnpm exec playwright install chromium
pnpm test:signer-browser
pnpm test:replacement-browser
pnpm test:e2e
```

The payment suite requires local PostgreSQL tools and creates a temporary database with simulated wallets. The browser tests use the site on port 5240 and start it if needed. The web app uses Next.js and React, with Hugeicons throughout the website and booking flow. It serves DM Sans locally for text and uses Inter’s tabular figures for the split preview, limit choices and receipt amounts.

See the [Quorate design standard](DESIGN.md) for page layouts, typography, payment labels and visual checks.

## Rebuild the artwork

Run `pnpm art` with Bash, a C++17 compiler, pkg-config, libwebp, FFmpeg with libx264 and Playwright Chromium installed. The C++ renderer draws a rotating football and the light along its edge. The build writes desktop and mobile versions of the same 10-second loop and its opening frame to `apps/web/public/art`. The homepage has a pause control and starts with the still frame when reduced motion is enabled.

The renderer also draws the ten segments of the ring in the [money back example](http://localhost:5240/#return). Two lighter segments represent the players who joined after booking. In [How it works](http://localhost:5240/#how), scroll on desktop or select a step to see the invitation, spending limit and both booking outcomes.

The same command renders the silent 20-second booking walkthrough using the current prices from the domain package. Run `node apps/web/art/film.mjs` to rebuild just the walkthrough. The web app serves the prebuilt files. Choose **Watch demo** on the homepage or pitch photo to play the walkthrough.
