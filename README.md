# Quorate

**Can we play tonight?** Set the most you’ll spend. If everyone can afford the same share, book the pitch together. If more people join later, the original players get the difference back.

| What you can check here | Status |
|---|---|
| Football and group class | Interactive local examples using the same price and repayment functions |
| Captain and player dashboard | Play through a shared booking with separate browser profiles or sample players |
| Demo venue, holds, receipts and refunds | Simulated in test CKB with zero fees |
| Fiber testnet | Disabled by default. Five [private practice runs](docs/fiber-device.md#verification-record) covered 133 attempts with a browser-controlled P10 wallet. A physical phone and real pitch still need separate checks. |
| Recovery and receipts | Verified two worker restarts and an offline refund on testnet. Players can report a receipt line and follow the venue’s response in their private inbox. |
| Weekly plans | [Both six-week outcomes](docs/standing.md#six-week-rehearsal) verified on Fiber testnet with managed test wallets and compressed booking windows. Phone payments require separate approval. |
| Hosted wallet | [One routed return](docs/hosted-rehearsal.md) reached a native signer after reconnect. The receiver gained 1.80 test CKB. |
| Test pool maintenance | [27 live fixtures](docs/maintenance.md#testnet-record) including 25 full games, one unfilled game and one late admission. All 260 maintenance credits verified. [Recovery checks](docs/maintenance.md#recovery-checks) covered real deadlines, an independent payer, daily limits and a restored spare. |

Quorate combines private price limits, a venue booking and money back for earlier players when the game grows.

## Try the web demo

Open [usequorate.xyz](https://usequorate.xyz/), go straight to the [Riverside invitation](https://usequorate.xyz/demo) or try the [separate paid game](https://usequorate.xyz/demo/returns). Both games simulate the booking and payments in test CKB. Refreshing keeps your place in the current tab. **Start over** resets the selected example. **Create a game** stores a simulated game on the hosted server so other browsers can join it. Live Fiber payments are switched off on the hosted site.

See the [testnet evidence](https://usequorate.xyz/evidence) for the private Fiber runs behind the simulations.

To run it locally, use Node.js 24 and pnpm 10.33.0 from the repository root, then open [localhost:5240](http://localhost:5240/).

```sh
pnpm install --frozen-lockfile
pnpm dev
```

## Organise a shared game

Open the [dashboard](http://localhost:5240/dashboard). **My games** lists your fixtures. **Receipts** shows your own holds and payments. **Refunds** separates money owed from money received. The Riverside example on the overview is separate from your totals.

1. Choose **New game**, set the pitch fee and kick-off in London time, then review and publish the invitation. Use nine sample players for a one-player finish, eight for late arrivals or an empty group for your own team.
2. Copy the link. Open it in a second browser profile on the same server. Choose a limit. Until the captain closes the invitation or the deadline passes, you can edit it or leave.
3. In the original browser, choose **Close now** and check the proposed split. If the group falls short, all holds are released. Once booked, each player can open their receipt, export a CSV or download a demo calendar event.
4. To try a refund, book eight players at 9 each. Joining one at a time, the ninth pays 8 and the tenth pays 7.20. After 15.20 in refunds, the venue keeps 72 of the 87.20 collected. The separate refund demo admits both players together.
5. **Play again** prepares the next weekly game with a fresh invitation and empty roster. Review the new date and fee before publishing.

This demo uses a browser cookie for identity and a writable SQLite database at `apps/web/.data/games.sqlite`. Clearing the cookie removes access to that profile. Visitors need to reach the same server. A localhost link only works on the host computer. Active pages refresh every five seconds. Deadlines are applied on the next request for that game. No venue is contacted and no funds move.

## Try the offline examples

Open the [example page](./examples.html) in any current browser. It runs entirely on your device: no install, account, network connection or test tokens. All amounts are illustrative test CKB.

1. **Football.** Nine friends want a pitch costing 72. Only seven can pay 8. Join at 7.20 and all ten can play. The unused 12.60 of their combined limits is released before collection.
2. **Paid game.** Try a separate booking where eight have already paid 9 each. Admit two more at 7.20 and simulate eight payments back. The venue collects 86.40 in total, sends back 14.40 and keeps 72.
3. **Group class.** Join as the fifth student at 12. Add Mo at 10 and simulate five payments of 2 back. Jo’s final cost is 10 and the tutor keeps 60.

Open **How the split works** to check the arithmetic. **Start over** resets the current example.

## Why use Fiber for this?

[Stripe can hold a card payment](https://docs.stripe.com/payments/place-a-hold-on-a-payment-method) too, and [ProPitch](https://propitch.ng/) already refunds games that don’t fill. Quorate is built for the group that plays every week:

- **Set up once, then every week.** Each player opens a channel once and reuses it for every booking and every payment back.
- **Unused money is released, not refunded.** If too few people join, or the final price is below your limit, the extra is released before anything is collected. Under our pilot policy Quorate charges no fee for a game that doesn’t happen. ProPitch’s Group Play keeps a small fee.
- **Money back goes straight to each player.** When a paid game grows, the venue pays each earlier player their difference directly, and each player can check it in their own wallet. The captain never collects or redistributes money.

The first booking needs a funded wallet, which takes longer than a card checkout. After that, every booking and every payment back runs over the same channels.

## Who controls the money?

In the [Fiber testnet workspace](http://localhost:5240/dashboard/testnet), each tester connects with a private access code. The prepared profile uses team-operated wallets. In the interactive profile, P10 signs each decision in a [separate wallet](apps/web/server/signer/README.md). Its local Fiber node holds the channel keys. The other nine players use prepared wallets.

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

Run `pnpm art` with Bash, a C++17 compiler, pkg-config, libwebp, FFmpeg with libx264 and Playwright Chromium installed. The C++ renderer draws a rotating football and the light along its edge. It writes a 12-second loop and its first frame to `apps/web/public/art`. The homepage has a pause control and starts with the still frame when reduced motion is enabled.

The renderer also draws the ten segments of the ring in the [money back example](http://localhost:5240/#return). Two lighter segments represent the players who joined after booking. In [How it works](http://localhost:5240/#how), scroll on desktop or select a step to see the invitation, spending limit and both booking outcomes.

The same command renders the silent 20-second booking walkthrough using the current prices from the domain package. Run `node apps/web/art/film.mjs` to rebuild just the walkthrough. The web app serves the prebuilt files. Choose **Watch demo** on the homepage or pitch photo to play the walkthrough.
