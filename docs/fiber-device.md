# Browser wallet on Fiber testnet

For ten people signing from their own phones without Tailscale, use the [independent phone trial](independent-phones.md).

Use this mode when the tenth player should control a Fiber node in their own browser. P10 generates the Fiber and CKB signing keys locally. The operator runs the venue, nine prepared players and, optionally, a separate substitute. The operator supplies the browser software and the test grant. The browser trusts the software served from that origin. Test CKB has no cash value.

The [Mac signer](fiber-testnet.md#phone-invitations) uses a different profile. In that mode a phone signs an approval and a Mac node signs the transfer. An invite for one mode cannot migrate an existing payment to the other.

## If the phone loses its connection

Return to the original wallet tab in the same browser. Keep the private network connected and leave that tab in the foreground. The wallet reconnects, checks its identity and the venue peer, and refreshes the balance. Reconnecting never authorises another payment. After a lost reply, check the original game receipt before acting. A refund stays due until the payment verifies. Claim again only when the receipt offers that action.

Keep site data and the original profile. Clearing storage can strand the signing keys. If the browser lacks shared memory or the other required features, stop before pairing. The [browser tests](../tests/device-browser.integration.ts) exercise reconnection using a simulated SDK. The WebKit test build lacked shared memory, so it only verified the unsupported-browser message. Physical phones require their own check.

### If the wallet stays on Opening channel

Keep the original tab in the foreground with the screen awake. A disconnect before acceptance can leave a request on the phone after the venue has dropped its offer.

- **Channel request stalled** — Tap **Cancel stalled request** once. The wallet checks both peers and the unspent grant before withdrawing the request. Wait for **Ready to open a channel**. Opening a new channel takes a separate tap and uses the same grant.
- **Opening channel** or **Confirming** — Leave the wallet connected. Once the venue records acceptance, preserve the channel even if the phone goes offline. A committed funding transaction still needs both peers to exchange readiness messages.
- **Check channel status** — Reconnect in the original browser. If the message persists, ask the operator to check the channel records below. Keep the wallet, the original grant and both acceptance records intact.

## Run a practice booking

1. Keep the host running and connect the phone to the same private network. Scan the current single-use pairing QR in a regular browser. Choose **Create device wallet**. Stay in that browser for the entire run.
2. Wait for funding and select **Open channel**. The channel uses 300 test CKB, including a 100 test CKB reserve. The signer pays a separate opening transaction fee. Wait for **Ready** and check the 200.00 available balance. The venue contributes 150, including its own reserve.
3. Sign in to the practice desk with its local practice code. Open the empty game after the practice calendar hold. As P01, choose **Review nine practice players**. Review seven limits of 9.00 and two of 7.20. Check the authorisation box only if entitled to operate those test wallets. Approving puts up to 77.40 test CKB on hold.
4. On the phone select **Open practice invitation**, enter the player access code and refresh. Choose 7.20, review the hold and open the wallet request. If a second tab says the wallet is already open, switch back to the original wallet tab. The second tab only forwards the request. Check the venue, time, amount, limit and fee. Approve or decline. A 7.20 limit needs one approval. A 9.00 limit can need three. The wallet holds 7.20 + 0.80 + 1.00 as separate conditional payments. With ten players, the venue collects 7.20 and cancels the other two holds without charge.
5. Keep the wallet available. On the practice desk wait for ten verified players, close joining as P01, switch to V and confirm the reservation after the 72.00 collection verifies. The 12.60 of unused holds is released. A pass becomes available after confirmation.
6. To test a refund, cancel the confirmed practice booking as V. On the phone choose **Open game receipt** in the paired wallet. If you closed the tab, reopen the wallet in the same browser. It links to the most recent game you approved, even when a different practice invitation is available. Enter your player code if asked. An approval alone does not prove a payment. On the receipt choose **Claim** for 7.20 and confirm **Request**. Keep the wallet online in the foreground. If it disconnects, reconnect. Return to the receipt and refresh. Check that **Received** is backed by both wallets. Use the practice desk role switcher to claim each prepared player's return.
7. To test a replacement before cancelling, request a replacement from a paid place. Switch to P11 to join the queue and accept the exact amount. Confirm as V. Check that the original pass is invalid and the new holder can check in. The original holder claims the replacement refund. A later venue cancellation refunds the current holder once.

A lower share after collection also needs a new payment. In the [prepared wallet run](fiber-testnet.md#private-testnet-results), the venue paid each earlier player 1.80 after the share fell from 9.00 to 7.20.

To compare the nine-player outcome, close joining before P10 joins. The 23 holds should release without a debit. Allow all transfers to finish before using another practice slot.

## Other workflows

- **Inbox** shows game decisions and personal wallet actions. Turn on price alerts from a game. A refund due and the subsequent payment have separate entries. Dismissing a notice leaves the underlying obligation intact. Notifications stay inside Quorate.
- **Report a problem** opens a case for one receipt line. Choose the issue and save the case reference. Venue staff can review that case and reply. The player can check the history and request another review after closure. The 24-hour review target is a display target. Support cannot send funds or overwrite a payment result.
- **Weekly plans** show six dates with an in-app reminder or individual approval, a price ceiling, a monthly budget and skip, pause and revoke controls. Use the original invitation to edit a plan from the phone. Changing a plan invalidates earlier join reviews, including the nine-player practice shortcut. Previously approved holds still reconcile. This phone wallet always requires approval. [Managed weekly auto-join](standing.md) uses a different account and private worker.
- **Combine two groups** starts on a separate empty invitation before any payment. Two captains confirm six and four places. All ten players separately approve the 7.20 split. Existing reservations stay with their original game.
- **Venue settlement report** filters by service or settlement date and exports integer amounts to CSV. A mismatch between the booking and the ledger blocks export. At attendance, use a pass code if the browser lacks native camera detection. Provisional entries require reconciliation.
- **Venue console** uses a separate profile. Only an authorised operator can block an actual field, record the corresponding calendar reference, and confirm or release it. Keep practice records separate. See [venue setup](fiber-testnet.md#venue-console).

## Operator setup

Use Node 24 with TypeScript stripping, pnpm, a private TLS certificate, PostgreSQL and the [prepared testnet environment](fiber-testnet.md#prepare-a-private-installation). Keep private files outside the checkout in a mode 0700 directory, with individual files set to 0600. Set `QUORATE_ENABLE_TESTNET=1` only for the private processes. The public demo defaults to simulation.

The device configuration needs an HTTPS `origin` with an explicit port, a distinct HTTPS `phoneOrigin` on the same host, private Tailscale IPv4 `bind`, absolute paths `cert` and `key`, a loopback testnet venue node configuration in `venue`, its local peer WebSocket `peerPort`, an unused loopback `gatewayPort`, independent random hex values for `token` (32 bytes) and `code` (16 bytes), and a one-time pairing expiry `pairUntil` in Unix milliseconds. Pin the venue public key. Do not expose a native wallet RPC listener.

1. Start `pnpm fiber:device "$DEVICE_FILE"`. Give the invited player a private QR encoding the wallet origin followed by `/#pair=` and the one-time code. Keep this distinct from the game invitation. The service strips the fragment, pairs one profile and stores the public binding in the adjacent SQLite file.
2. An operator can read the public funding lock from the binding. Use a capped testnet grant of 400 test CKB in one cell. After confirmation, run `pnpm fiber:device-setup funded "$DEVICE_FILE"`. The command checks the lock, testnet genesis and confirmations. It cannot send funds.
3. When the player opens the channel, the authorised operator can run `pnpm fiber:device-setup accept "$DEVICE_FILE" --approve-150-test-ckb`. This commits a venue contribution. The command checks both sides, the private native asset channel and the expected reserves. Preserve the acceptance journal on any failure. Wait for `pnpm fiber:device-setup check "$DEVICE_FILE"` to pass in both directions.
4. Create fresh practice and operator profiles with distinct pool secrets and role codes. Set `device` to true. Use the registered browser public key, the loopback gateway URL and the gateway token for P10. Set the two origins to match the device configuration. A full roster substitute requires a distinct funded P11 and a separate code. Preserve previous profiles with open obligations.
5. Start a worker and a loopback web process per profile. Run `pnpm fiber:phone "$PHONE_FILE"` with the invitation TLS settings, `webPort` and the profile paths. Device profiles omit the Mac signer port. Keep the wallet online for initial admission. An isolated preview uses `QUORATE_STAGE=1` at build and start.
6. For the practice-wallet shortcut, publish and lease the practice slot, then run `pnpm fiber:device-setup invite "$DEVICE_FILE" "$PRACTICE_FILE" "$GAME_ID"`. Other games use **Copy phone link** on the captain or venue desk. Never include role codes in a shared link.
7. With the original wallet connected and a completed run, set `QUORATE_FIBER_CONFIG` to its private profile and run `pnpm fiber:device-audit`. This read-only check compares original payment hashes against payer and recipient, verifies ledger postings and checks direct channel balances. It fails closed when a wallet is unavailable or a transfer remains open.

### Run on a private Linux host

Use a dedicated service account, Node 24 and a persistent private directory for the device configuration, SQLite journal and channel records. Give the wallet an explicit HTTPS port such as 8491 and the invitation a separate port such as 8492 on the same Tailscale hostname. Use a certificate for that hostname and the host's Tailscale IPv4 address for `bind`. The wallet serves TLS and WebSockets directly. Keep the venue RPC, native peer, device gateway, operator desk and database on loopback.

The wallet origin includes the port. Changing the hostname or port strands the browser's stored identity. Use a fresh device profile for a new origin and preserve any original profile and server needed to settle outstanding payments or refunds.

For an unattended host, initialise the unused profile with a future `pairUntil` in Unix milliseconds. Start the device service after the private network and venue node are available.

```sh
QUORATE_ENABLE_TESTNET=1 QUORATE_RENEW_UNUSED_PAIRING=1 pnpm fiber:device "$DEVICE_FILE"
```

With this opt-in, the running service replaces an expired unused code with a new 12-hour code on startup and at each expiry. It verifies the existing journal, configuration and channel records under the same checks as manual renewal. A missing journal on an expired profile blocks startup. The first successful pairing stops renewal immediately, before registration and funding. Reopening an already paired browser works after the original expiry.

Only the operator's private control should read the current pairing link from the device configuration. Reload it when a QR expires and suppress it as soon as the wallet is claimed. Keep codes and links out of service logs, public routes and game invitations. This setting covers the login code only. The testnet grant, channel acceptance, player approval and venue confirmation have their own checks.

### Check a phone run

From the operator's private shell, use `QUORATE_ENABLE_TESTNET=1 pnpm fiber:device-setup status "$DEVICE_FILE"`. It reads the local records and queries the wallets without sending a payment or submitting a channel transaction. An exit code of 0 means the pinned channel passed the 9.00 test CKB check in both directions. Code 2 means setup is incomplete. Code 1 means verification failed. `invitationPublished` only tells you that the practice link was saved. Check the deadline and available places on the invitation.

| Stage | Next action |
| --- | --- |
| `awaiting-pairing` | Connect the phone to Tailscale. Open the private QR in a regular Safari or Chrome profile and create the wallet. |
| `expired` | Stop the wallet service and renew the unused code as described below. |
| `registering` or `wallet-unreachable` | Bring the original wallet tab to the foreground. Reconnect in the same profile if needed. |
| `awaiting-funding` | Check for an existing grant at the paired funding lock before sending anything. Verify the confirmed cell using step 2. |
| `funded` | Choose **Open channel** once on the phone. |
| `channel-requested` | Review the offer and use the operator acceptance procedure in step 3. If the venue has no offer, check the phone for **Channel request stalled**. |
| `acceptance-unresolved` | Preserve the journal and reconcile the original channel with both wallets. Never repeat the venue contribution. |
| `confirming` | Keep both wallets connected while the channel opens. |
| `ready` | Use the practice invitation or a fresh operator-issued game link. Review the fixture and amount in the wallet before approving. |

To renew an expired, unused QR, first stop the device service and its automatic restarter. Run `QUORATE_ENABLE_TESTNET=1 pnpm fiber:device-setup renew "$DEVICE_FILE" --apply`. Restart the service and privately regenerate the QR from the updated configuration. The new code lasts 12 hours. The command replaces only the code and expiry, refuses a busy gateway, and checks the journal for any previous pairing, onboarding, decisions or channel records. If it refuses, preserve all records and check the original browser profile. Never use renewal to recover a paired wallet.

After a completed P10 payment, keep the wallet open and set `QUORATE_FIBER_CONFIG` to the corresponding game profile. Run `QUORATE_ENABLE_TESTNET=1 pnpm fiber:device-audit --device-file "$DEVICE_FILE"`. The check binds the browser and channel to the profile, matches decisions by hash, fixture, amount and time, and requires a settled P10 payment. The `pairedBrowser` totals cover the audited profile. Use the ordinary audit in step 7 for a profile with only refusals or unfilled games.

The records establish which browser key paid. To document a physical phone test, also record the actual phone OS, browser version, approval tap and receipt outcome. Keep private links, pairing codes and raw wallet data out of the record.

## Recovery

Reopen the same origin in the same browser profile, choose **Reconnect** and return to the original invitation. If a request has been submitted, verify that hash before considering any further action. A lost response is never an instruction to pay again. Keep the wallet open for refund delivery. A phone OS can suspend background tabs. Other participants may see a pending status until the wallet reconnects.

For an interrupted claim, keep the original receipt. While evidence is incomplete the amount remains due and a second claim is blocked. If a send was reserved but never observed, recovery requires a missing payer session, the matching cancelled or expired invoice, and no locks on either end. A new claim requires an explicit player action. A previously observed transfer stays under review if its evidence conflicts.

The device stores encrypted keys in IndexedDB using a non-exportable browser key. The node state and approval history also depend on persistent browser storage. Clearing site data or losing the profile can permanently remove access. There is no seed import, remote key backup or automated recovery after storage loss. Preserve the browser profile and operator journals while a channel remains funded.

## Verification record

On 15 December 2026, Chromium 151.0.7922.34 on macOS ran a browser node with a 390 by 844 viewport. Both the JS wallet package and native venue node used 0.11.0-rc2. The SDK package embeds the WASM worker. The served bundle SHA-256 was `2e2b6c319e24055aa73b46ea44bcf3ac2e4bdcf1aa5f487a60d017bb2f348421`. The browser key fingerprint was `a4a90680b203` and the funding outpoint fingerprint was `6aa6fd9e595b`. Identifiers below are truncated SHA-256 digests. These were private testnet runs with practice calendars.

| Run | Result | Attempts |
| --- | --- | ---: |
| `ba9fa721712c` | The browser supplied the tenth 7.20. Of 84.60 held, 72.00 settled and 12.60 released. A subsequent cancellation returned all 72.00. | 34 |
| `cff299ddf896` | Browser refused. No payer transfer, invoice cancelled and no charge. | 1 |
| `3adb61050db4` | A 72.00 booking received a 7.20 replacement payment. The pass transferred, the first check-in succeeded and the repeat was recognised. Replacement and cancellation returns totalled 79.20. | 22 |
| `de88dda39275` | Practice desk prepared nine players. The unfilled game released 77.40 and collected zero. | 23 |
| `d57e79a959ef` | Eight players paid 9.00 each. The ninth joined at 8.00 and the tenth at 7.20. Earlier players received 8 × 1.00 and 9 × 0.80. Cancellation returned 10 × 7.20. | 53 |

### Interrupted collection and refund

In `d57e79a959ef` the isolated worker stopped twice after a successful Fiber settlement call and before the local result was recorded. The first interruption was the third collection. The second was a 1.00 return. After the 60-second job leases expired, both original hashes appeared exactly once in the payment journal. A separate P10 return remained due while the browser was closed. The browser lost its control connection during the reconnect test, showed **Reconnect**, and resumed with the same keys. The case for that refund could be closed once both wallets confirmed receipt.

Before cancellation, 87.20 collected less 15.20 returned left 72.00. After cancellation the full 87.20 had been returned. The 375px HTTPS invitation test included an inbox read, the receipt case, and P10’s final 7.20 claim.

All 133 attempts were read again from both endpoints. The audit matched after a cold restart of the paired browser. Each cancelled or unfilled game's postings netted to zero per account. P10 returned to 200.00 available with no outstanding locks. The Chromium wallet resumed the same identity after reload and excluded a second signing tab. WebKit connected a separate unfunded browser node and recovered its identity. Physical phone signing, native camera scanning and an external venue booking remain unverified. [Weekly testnet evidence](standing.md#live-check) uses managed test accounts.
