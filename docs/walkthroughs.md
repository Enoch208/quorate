# Quorate walkthroughs

[Back to Quorate](../README.md) · [Run the web demo locally](../README.md#run-locally) · [Verify a recorded payment](receipts/README.md)

The first three walkthroughs use simulated payments. For a real Fiber testnet transfer, [play the tenth spot](https://live.usequorate.xyz/live) with a team wallet. Test CKB has no cash value.

## Try the simulation

Choose **Try as a player** or [**Captain a game**](https://usequorate.xyz/games/new). The simulation uses no wallets and reserves no pitch.

1. On the [home page](https://usequorate.xyz/), choose **See the split**. Switch from **9 interested** to **10 with you** to see the price fall.
2. In the [booking demo](https://usequorate.xyz/demo), choose **See what happens without me**. Nobody pays. Select **Try joining** and join at 7.20 test CKB. Check the receipt.
3. In the [refund demo](https://usequorate.xyz/demo/returns), add two players to a separate paid game. You’re owed 1.80 test CKB. Choose **Simulate all eight refunds** to see the money arrive.
4. Return to either walkthrough in the same tab to see your progress. Only shared games appear in dashboard totals.

## Organise a shared game

Open the [hosted dashboard](https://usequorate.xyz/dashboard) or your [local dashboard](http://localhost:5240/dashboard). **My games** lists your fixtures. **Receipts** shows your own holds and payments. **Refunds** separates money owed from money received. The Riverside example on the overview is separate from your totals.

1. Choose **New game**, set the pitch fee and kick-off in London time, then review and publish the invitation. Use nine sample players for a one-player finish, eight for late arrivals or an empty group for your own team.
2. Copy the link. Open it in a second browser profile on the same server. Choose a limit. Until the captain closes the invitation or the deadline passes, you can edit it or leave.
3. In the original browser, choose **Close now** and check the proposed split. With eight sample players and a ninth at 7.20, a nine-way split costs 8.00. Only eight can cover it. Those eight can book at 9.00 each. The ninth gets no place and pays nothing if joining closes now. Each player can open their receipt and export a CSV. Players with a place can also download a demo calendar event.
4. In a separate game, book eight players at 9.00 each. The ninth joins at 8.00. The tenth joins at 7.20. On the ninth player’s receipt, check **Owed to you**, choose **Simulate receiving 0.80 test CKB** and check **Received back**. The captain can choose **Simulate all refunds**. After 15.20 in refunds, the venue keeps 72.00 of the 87.20 collected.
5. **Play again** prepares the next weekly game with a fresh invitation and empty roster. Review the new date and fee before publishing.

This demo uses a browser cookie for identity and a writable SQLite database at `apps/web/.data/games.sqlite`. Clearing the cookie removes access to that profile. Visitors need to reach the same server. A localhost link only works on the host computer. Active pages refresh every five seconds. Deadlines are applied on the next request for that game. No venue is contacted and no funds move.

## Try the offline examples

Open the [example page](../examples.html) from your local checkout in any current browser. It runs entirely on your device without an install, account, network connection or test tokens. All amounts are illustrative test CKB.

1. **Football.** Nine friends want a pitch costing 72. Only seven can pay 8. Join at 7.20 and all ten can play. The unused 12.60 of their combined limits is released without charge.
2. **Paid game.** Try a separate booking where eight have already paid 9 each. Admit two more at 7.20 and simulate eight payments back. The venue collects 86.40 in total, sends back 14.40 and keeps 72.
3. **Group class.** Join as the fifth student at 12. Add Mo at 10 and simulate five payments of 2 back. Jo’s final cost is 10 and the tutor keeps 60.

Open **How the split works** to check the arithmetic. **Start over** resets the current example.

## Who controls the money?

In the shared simulation, each player can choose **Simulate receiving** on their receipt. The captain can also simulate all refunds. In public live practice the worker claims each refund automatically for the team wallets.

For a private testnet claim, open your receipt, choose **Claim** and confirm **Request**. Keep your wallet online. If it disconnects, reconnect and refresh the receipt. Check for **Received**. Quorate verifies payment at both wallets. The venue pays each wallet directly.

In the [private Fiber testnet workspace](fiber-testnet.md), each tester connects with a private access code. The prepared profile uses team-operated wallets. In the interactive profile, P10 signs each decision in a [separate wallet](../apps/web/server/signer/README.md). Its local Fiber node holds the channel keys. The other nine players use prepared wallets.

The venue can offer a slot in the [operator console](fiber-testnet.md#venue-console). Staff block the field on their own calendars and record the reference before anyone can join. A cancellation after collection creates a repayment claim for each affected player. The practice calendar is separate and never books a pitch.

In [device wallet mode](fiber-device.md), the browser generates the P10 signing keys, opens its own channel and signs the transfer. A second tab can pass an invoice to the wallet. Only the wallet tab can approve the payment. The other nine accounts and the optional substitute are team-operated.

For a [private phone invitation](fiber-testnet.md#phone-invitations), P10 opens an HTTPS link and signs approvals in a separate browser tab. The captain and venue stay on the Mac. The phone holds an approval key and the funded Mac node holds the Fiber channel keys.

The [operator guide](fiber-testnet.md) covers the disabled default, private configuration, two-way payment checks, and recovery. The worker only records a completed transfer after checking both wallets. Testnet data stays separate from demo bookings.

The [weekly auto-join guide](standing.md) covers the separate managed test wallet, browser enrolment, limits and revocation. The default app has no standing payment authority.

## Verify locally

For an isolated checkout, run `bash scripts/review.sh`. The [reviewer checks](verification.md) list prerequisites and evidence for each PRD scenario.

```sh
pnpm typecheck && pnpm lint && pnpm test && pnpm build
pnpm test:payments
pnpm exec playwright install chromium
pnpm test:signer-browser
pnpm test:replacement-browser
pnpm test:e2e
```

The payment suite requires local PostgreSQL tools and creates a temporary database with simulated wallets. The browser tests use the site on port 5240 and start it if needed. The web app uses Next.js and React, with Hugeicons throughout the website and booking flow. It serves DM Sans locally for text and uses Inter’s tabular figures for the split preview, limit choices and receipt amounts.

See the [Quorate design standard](../DESIGN.md) for page layouts, typography, payment labels and visual checks.

## Rebuild the artwork

Run `pnpm art` with Bash, a C++17 compiler, pkg-config, libwebp, FFmpeg with libx264 and Playwright Chromium installed. The C++ renderer draws a rotating football and the light along its edge. The build writes desktop and mobile versions of the same 10-second loop and its opening frame to `apps/web/public/art`. The homepage has a pause control and starts with the still frame when reduced motion is enabled.

The renderer also draws the ten segments of the ring in the [money back example](http://localhost:5240/#return). Two lighter segments represent the players who joined after booking. In [How it works](http://localhost:5240/#how), scroll on desktop or select a step to see the invitation, spending limit and both booking outcomes.

The same command renders the silent 20-second booking walkthrough using the current prices from the domain package. Run `node apps/web/art/film.mjs` to rebuild just the walkthrough. The web app serves the prebuilt files. Choose **Watch demo** on the homepage or pitch photo to play the walkthrough.
