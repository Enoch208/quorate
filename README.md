# Quorate

**Can we play tonight?** Set the most you’ll spend. If everyone can afford the same share, book the pitch together. If more people join later, the original players get the difference back.

| What you can check here | Status |
|---|---|
| Football and group class | Interactive local examples using the same price and repayment functions |
| People, inventory, holds and receipts | Simulated with fictional participants and zero fees |
| Testnet payments, venue confirmation and personal-wallet signing | Separate integration work. The example page never connects to a wallet or a venue |

Quorate combines private price limits, a venue booking and money back for earlier players when the game grows.

## Try the web demo

Use Node.js 24 and pnpm 10.33.0 from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open [Quorate](http://localhost:5240/), go straight to the [Riverside invitation](http://localhost:5240/demo) or try the [separate paid game](http://localhost:5240/demo/returns). Both games simulate the booking and payments on your device. Refreshing keeps your place in the current tab. **Start over** resets the selected example.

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

In the planned testnet setup, our team runs the venue node and the prepared wallets. The venue software checks the group and slot before revealing payment secrets. Fiber enforces the payment conditions. The venue still has to confirm the booking. If money has already moved and the booking fails, repayments are required. Opening, routing and closing channels can carry costs.

## Verify locally

```sh
pnpm typecheck && pnpm lint && pnpm test && pnpm build
pnpm exec playwright install chromium
pnpm test:e2e
```

The browser tests use the site on port 5240 and start it if needed. The web app uses Next.js, React, Lucide and locally hosted Geist and Inter variable fonts.

## Rebuild the artwork

Run `pnpm art` with a C++17 compiler, pkg-config and libwebp installed. The renderer writes the illustrations, sprite sheets and motion keyframes to `apps/web/public/art` and `apps/web/app/motion.css`. The web app serves the prebuilt files. It does not need a compiler at runtime.
