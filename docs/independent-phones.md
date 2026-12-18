# Ten phone wallets on Fiber testnet

Use this trial when all ten players need their own signing keys. The [managed trial](field-trial.md) remains available for earlier receipts. A pairing in one trial does not transfer a wallet, booking, debt or payment into the other.

## Before the game

1. Obtain consent to use testnet and agree how the real venue fee will be handled. Test CKB has no cash value. Only the organiser uses the private network for the desk. Keep the desk passwords and the file with all ten setup links private.
2. Give each person **one** setup QR or link. It assigns a seat from P01 to P10. P10 needs a new wallet too. Setup is single use and expires seven days after provisioning. The secret stays in the URL fragment. If a link reaches the wrong person, pause the trial and check the binding before assigning that seat.
3. Open the link in a regular mobile browser. Check the player number before choosing **Create device wallet**. Browser storage, shared WebAssembly memory, Web Locks and a working secure connection are required. If the device blocks setup, try a compatible browser before pairing. When a network blocks port 8443, try mobile data. The [browser isolation requirements](https://developer.mozilla.org/en-US/docs/Web/API/Window/crossOriginIsolated) apply to the wallet page.
4. The phone generates and stores its own Fiber and funding keys. Leave the tab open for the one-time 400 test CKB grant. After confirmation, choose **Open channel** once. The wallet supplies 300 including its 100 reserve. The venue supplies 150. There is a separate on-chain opening fee. Wait for **Wallet connected**. Preserve the exact browser, site data and original wallet origin. The operator supplies the browser software and cannot restore a lost key.
5. Have all ten wallets open at the same time. Run the read-only check below. Wait for ten ready channels and a current worker heartbeat. A passing check at this stage enables the venue workflow. It cannot establish attendance, payment or a calendar hold.

## Book and verify

- The private desk on port 8764 becomes available after all ten channels verify. Use the **venue** credential to offer a slot. Publish it using the **captain** credential. Block the real slot on the venue calendar, then grant the hold as venue with its actual reference. The opening deadline must fit the [venue rules](venue.md).
- The venue can now copy a team invitation and ten seat codes. Send each person only their own code, separately from the game link. The code is scoped to one game and remains useful for the receipt. The P01 staff login has no signing privileges. P01 must use the same player flow as everyone else.
- Each player opens the game in their paired browser, enters the code, selects a limit and reviews each payment in the original wallet tab. At the standard price, 7.20 requires one approval. Higher limits can require additional approvals. Keep the wallet in the foreground during settlement. A decision recorded by the gateway is insufficient to count a payment.
- Close joining only after the roster and verified holds agree. If ten shares of 7.20 settle, they total 72.00 test CKB. Unused holds are released. Confirm the actual reservation as venue and check the passes. If a refund is due, request it on the original receipt, reopen the wallet and check the receipt again. A disconnected recipient can reconnect later. Never resubmit solely because a reply was lost.
- Run the audit with all ten wallets open after settlement. It matches approval records and both endpoints for the original hashes, channel identities, funding outpoints, pending locks and ledger totals. It requires at least one game with ten verified payers. Record the physical device and browser checks separately with each person's consent. Keep pairing links, access codes, passes, approvals, keys and private references out of footage.

## Operation

On an installed VPS, run these commands as the pilot account from the deployed build.

```sh
cd "$HOME/.local/share/quorate-pilot/independent/base"
bash scripts/pilot/independent-vps.sh check
# After a completed game
bash scripts/pilot/independent-vps.sh audit
```

An offline wallet can take time to return. If the check shows a stalled channel, follow [channel recovery](fiber-device.md#if-the-wallet-stays-on-opening-channel). A missing or ambiguous grant or acceptance requires inspection of the original transaction, its destination and both journals. Do not regenerate settings, transfer again or remove a channel record. Existing grants are pinned before broadcast. The independent worker never sends a player payment on the phone's behalf.

### Installation details

The installation extends the [private pilot](fiber-vps.md) and its existing public team listener. It requires the same Linux paths, private legacy venue profile, preverified venue channel, testnet sponsor adapter, Docker network, Caddy site and a separate built copy at `independent/base`. The sponsor adapter is taken from the pinned private installation. No raw signing material is in this repository.

- On a fresh installation only, use `bash scripts/pilot/independent-vps.sh init https://usequorate.xyz:8443`. Keep the generated operator settings and ten wallet journals owner-only. Do not use init to recover an existing run. The venue needs test CKB sufficient for ten grants, channel contributions, fees and change. The sponsor batches waiting phones into one transaction, checks its outputs and leaves separate venue cells for channel openings.
- Start with `bash scripts/pilot/independent-vps.sh start`. Confirm the private web build, the loopback wallet and team listeners and their TLS relays before enabling the public proxy. The sponsor process alone mounts the venue signer. The private desk and worker wait for the ten verified identities. No real slot is offered automatically.
- The [proxy installer](../scripts/pilot/independent-proxy.sh) validates the combined Caddy config and preserves a rollback copy. It uses [Caddy upstream TLS verification](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy) and a separate TCP listener for 8443. Only the wallet paths and authenticated WebSockets reach the signing gateway. The regular site strips the wallet cookie. The public game site serves both invitation profiles. The private desk, node RPC and database stay off public routes.
- Keep the same origin, wallet directory, published profile and private operator state across restarts. Check the private TLS files when they rotate. Renew the internal certificate before its 90-day expiry and update the pinned upstream trust at the same time. Recheck Docker bridge bindings after changes. Starting the scripts again does not replace running containers. If public access fails, restore the recorded Caddy configuration, keep the payment worker running for reconciliation and preserve all payment history.

## Evidence boundary

The December 18 rehearsal connected ten temporary Chromium browser identities through the public HTTPS and WebSocket gateway to the actual testnet venue. All ten recovered the same identities after reload. Their funding locks were distinct. Operator funding previews checked one and ten destinations without broadcasting. These temporary sessions received no grants. The [gateway](../tests/device-seats.integration.ts), [invitations](../tests/independent-invites.integration.ts) and [payment recovery](../tests/independent-payments.integration.ts) tests use controlled test doubles for the financial workflow. The physical ten-phone trial must supply its own verified payment and venue evidence.
