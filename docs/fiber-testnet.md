# Fiber testnet operator guide

**Default state — payments off.** The public demo uses SQLite and browser state. The separate [testnet dashboard](http://localhost:5240/dashboard/testnet) requires a private server configuration, explicit activation and an independent worker. With activation unset, the API rejects writes and the worker exits before opening a database or contacting a wallet.

The private flow splits 72 test CKB among 8, 9 or 10 players. A prepared wallet authorises payments up to the player's chosen limit. The interactive profile sends P10 to a separate wallet for each outgoing approval. A venue can use its own calendar through an authenticated staff member. All transfers use test assets with no cash value.

## Private testnet results

On 15 December 2026, a private Chromium run used the built web app, its API, PostgreSQL and FNN v0.11.0-rc2 on CKB testnet. Ten player nodes each had a direct, bidirectional channel with the venue. Automated browser sessions controlled the prepared accounts. The venue confirmed internal test inventory. No customer funds, external venue or independent player wallets were involved.

| Check | Observed result in test CKB |
| --- | --- |
| Two-way probe | The first 7.20 hold cleared without a debit. A separate 7.20 payment settled and 1.80 came back. |
| Ten players with two different limits | The wallets verified 24 holds totalling 84.60. The venue collected ten shares of 7.20 and the remaining 14 holds released 12.60. |
| Nine players without an affordable split | All 23 holds released 77.40. Both sides of every channel ended at their starting balances. No charge or repayment occurred. |
| Eight players followed by a pair | The ninth player waited without paying. The tenth triggered two 7.20 collections. Eight earlier players each received 1.80. The venue retained 72.00. |
| Worker restart | After the third repayment the venue held 81.00 and owed 9.00. After restart the remaining five claims completed, with nothing outstanding. |

The operator rechecked 84 distinct hashes against both wallets, including three from the probe. The booking ledger recorded 44 payments with equal and opposite postings, 37 releases and no outstanding claims. The restart was an orderly stop between claims.

A second private run on 15 December 2026 used a dedicated authenticated P10 node and a practice calendar. P10 refused a 7.20 request, then approved a fresh request and reloaded the same paired wallet. Both browser signatures verified. The refused request had no payer payment and a cancelled invoice. The group reserved 84.60, paid 72.00 and released 12.60. After venue confirmation and cancellation, ten wallets each received 7.20. All 35 attempts were rechecked on both sides. The 40 ledger entries summed to zero and all ten channels returned to their starting balances. This run used an automated reviewer on a Mac. Mobile self-custody, a crash mid-transfer and an actual venue calendar entry remain separate checks.

## Fixed price and mixed groups

The standard invitation still uses staged holds. For a fixed eight-player booking, set the top-level `exactEight` flag to `true` in a separate static profile with `slot`, `inventory` in operator mode and individual V and P01–P10 access codes. Set `inventory.practice` explicitly. The fixture costs 72 test CKB. Only eight places are available, each with a single 9.00 hold. The booking releases all holds if eight players cannot pay. The captain only pays for their own place. This version excludes late entry, mixed groups, the operator desk, substitute and phone wallets, standing schedules, shared logins and maintenance.

For two groups of six and four, use a standard invitation with an operator calendar. Both captains approve one roster. Each player then approves 7.20 independently. The venue grants one slot and confirms one booking. A roster change invalidates the votes.

On 15 December 2026 both scenarios ran with team-operated test wallets, direct Fiber channels, the application service, the payment worker and private practice calendars. Each run ended with a venue cancellation to check the return journey. No external pitch was reserved.

| Run | Booking evidence | After cancellation |
| --- | --- | --- |
| `eb9dcf4245df` | Eight payments of 9.00, one confirmed booking and eight distinct passes. The captain paid 9.00. | Eight refunds of 9.00. The passes were invalidated. Both endpoints agreed on all 16 hashes. |
| `63e513699340` | Two captain approvals, ten payments of 7.20, one calendar lease, one confirmation, one recovered-slot attribution and ten distinct passes. | Ten refunds of 7.20. Both endpoints agreed on all 20 hashes. |

All ten channel balances returned to their baselines after each run. No locks or unpaid claims remained. See the [separate weekly wallet checks](standing.md#live-check) for automated participation.

## Interactive wallet

Use a separate funded payer and a private, two-way testnet channel to the venue. Keep the existing prepared profile intact. For a new payer the launcher accepts `pnpm fiber:setup --profile signer --directory "$SIGNER_NODE" --base-port 18542 --rpc-public-key "$BISCUIT_PUBLIC_KEY" < "$SIGNER_PASSWORD_FILE"`. Supply a dedicated Ed25519 Biscuit public key and keep the issuing key outside Quorate. After provisioning use the same options with `--restart`. Keep the payer RPC local and authenticated.

Follow the [signer setup and recovery guide](../apps/web/server/signer/README.md). Start it with `pnpm fiber:signer "$SIGNER_FILE"`. In the booking profile, set `walletOrigin` to the isolated signer origin. Point `nodes.P10` to the restricted gateway with its own token and the dedicated payer's public key. Keep the raw RPC credential exclusively in the signer configuration. Run the channel checks again. Use the original prepared pair for the two-way probe.

The review link opens the wallet on this computer. Pair one persistent browser once and review the venue, field, amount, limit and expiry before signing. A 7.20 maximum needs one approval. A 9.00 maximum can need three. A browser signature authorises the local agent. The node signs the Fiber update. A hold appears only after wallet evidence arrives. Keep the browser data, node directory, signer database and profile through restarts.

## Independent phone signing

[Device wallet mode](fiber-device.md) gives P10 a separate browser node with its own funding identity and a direct channel. Keep that profile separate from the Mac signer. On a private practice calendar, five testnet runs verified refusal, an unfilled game, substitution, a ten-player booking, returns to the original wallet and interrupted transfers. The [reconciliation record](fiber-device.md#verification-record) covers all 133 attempts.

## Phone invitations

Use the private HTTPS service for P10. The phone creates a non-exportable P-256 approval key in its browser profile. It signs the decision, amount, limit, expiry, invoice digest, payer, beneficiary, game and network. The local signer validates that decision and its funded Fiber node signs the channel update. The Mac operator retains control of the node. The other nine players use prepared wallets. The phone runs no Fiber node and has no channel keys.

1. Connect the phone and Mac to the same private Tailscale network. Use the Mac's tailnet IPv4 address and its [trusted HTTPS certificate](https://tailscale.com/docs/how-to/set-up-https-certificates). The invitation and wallet each need a dedicated HTTPS origin, for example the same private hostname on ports 8443 and 8444. Keep both origins stable after pairing.
2. Prepare a separate practice or venue-console profile and a fresh signer journal. See the [signer configuration](../apps/web/server/signer/README.md#use-a-phone). Set the booking profile's `phoneOrigin` to the invitation origin and `walletOrigin` to the other origin. Set the signer's `publicOrigin` to the exact wallet origin. Keep `nodes.P10.url` on the local restricted gateway. Use a fresh random P10 code, a separate pairing code and private files with mode 600. Preserve any old profiles with outstanding obligations.
3. Start the signer, worker and production web server bound to loopback. Use the same private profile for its worker and web server. Run `pnpm fiber:check` with the testnet environment before accepting a booking. An operator desk and a practice desk can share one phone service when their origins, database and wallet match.
4. Create a local, owner-only JSON settings file with `bind` set to the Mac's tailnet IPv4, absolute paths in `certificate` and `key`, an array of absolute booking profile paths in `profiles`, the local production website's numeric `webPort` and the signer's numeric browser `signerPort`. Keep the key private. Start `QUORATE_ENABLE_TESTNET=1 pnpm fiber:phone "$PHONE_FILE"`. The service exposes the invitation, its assets, the P10 actions and the isolated wallet. Keep all node, gateway, staff and database ports private.
5. Publish a slot as P01, grant the matching calendar block as V, then use **Copy phone link**. The invite contains only the game ID. Send the access code separately to P10. Each login is scoped to the selected invitation for up to twelve hours. The same link can reopen a receipt after joining closes.
6. On the phone, open the link in a persistent Safari or Chrome profile. Enter the player code and select **View invitation**. Request a 7.20 hold, open **Review in wallet**, check the origin and pair once. Sign or refuse. Return to the invitation and refresh. Keep browser storage intact. Reimbursements use the same invitation and require verified return transfers.

On 15 December 2026 a private HTTPS rehearsal used the production app, a phone-sized Chromium browser on macOS and real testnet channels. The refusal left balances unchanged. A fresh 7.20 approval survived reload. The venue collected 72.00, released 12.60 and returned 72.00 after cancellation. Rechecking both endpoints for 35 attempts, both browser signatures and the ledger confirmed all ten channels returned to their starting balances. WebKit also opened the invitation, with separate mocked signing tests. Physical iOS and Android devices remain unverified.

## Venue console

Use a separate private profile with a fresh encryption key, fresh access codes, the interactive gateway and `"operatorDesk": true`. Omit `slot`, `inventory` and `practiceDigest`. Use the same verified venue and P01 identities as the original probe. The worker needs PostgreSQL with the `btree_gist` extension for overlapping reservations. Run the worker and web server against this same profile on loopback. Give each participant only their own access code.

1. Sign in as V and offer a field and time in the browser's displayed time zone. Set the joining deadline within two hours and allow at least two minutes between the deadline and kick-off. Offering a slot sends no money and makes no external calendar change.
2. P01 reviews the latest offer and publishes the invitation. A replaced or expired offer cannot be published. A published game keeps its original terms.
3. V blocks the exact field and time on every external booking calendar. Record the unique hold ID without personal data. Confirm the exclusive block through the displayed expiry. Quorate records the grant and rejects overlapping grants for the same resource. Keep resource names consistent across offers.
4. Players can now join. After the group qualifies and closes, wait for payment verification. V selects **Review reservation** and **Start calendar check** before committing on the venue calendar. Wait for **Verify the reservation**, check the original entry, then record the final booking reference or a verified refusal. Leave an uncertain decision open. Follow the [venue recovery guide](venue.md#record-the-venues-decision).
5. For a cancellation, check that each payer can claim the outstanding amount. A claim is complete when both nodes verify the return. Preserve the original receipt and calendar reference.

The operator manages the external calendar. Quorate has no direct connection to a booking provider. Test CKB does not pay a commercial venue fee.

## Local practice

For a solo rehearsal, use another private interactive profile with distinct credentials, a static slot template and an `inventory` object containing `mode` set to `operator`, `practice` set to `true`, a field in `resource`, an IANA `timeZone` and UTC `endsAt`. Set `practiceDigest` to the SHA-256 hex digest of a separate random access code. Omit `operatorDesk`. Bind the server to 127.0.0.1. The practice code can act as all prepared roles on this desk. It never bypasses P10 signing. Individual codes cannot switch roles. Keep the practice credential private.

Start as P01, publish the invitation, switch to V and grant a practice block with a fresh reference. Stay on the invitation when switching roles. Choose P10 and review the hold in the wallet, then bring in the remaining players. Run one scenario at a time. The next practice slot appears after the prior game closes and all holds and repayments resolve. Published games keep their original dates and receipts. Practice uses real test CKB transfers and a separate calendar.

## Verify without any wallets

Run these checks at the repository root with Node.js 24 and pnpm. The database suite uses PostgreSQL's `initdb` and `pg_ctl` to create a temporary, private Unix socket cluster. Run as an ordinary user. It shuts down and removes only its own cluster.

```sh
pnpm test
pnpm test:payments
pnpm test:signer-browser
pnpm exec playwright test tests/testnet-ui.spec.ts --browser=chromium
```

Unit tests use isolated RPC responses. The database suite exercises durable decisions, authorisation, restarts, unique payment postings and the two-way probe with a wallet test double. Browser scenarios use intercepted responses. Passing them provides no evidence that transfers executed on Fiber.

With Chromium installed and the development server on port 5240, run `pnpm test:booking-browser` to connect the browser screens to the booking service and a temporary database. It intercepts the API inside the test, drives separate captain, venue and late-player sessions and checks an earlier player's receipt after a simulated repayment. It does not enable payments on the development server.

## Prepare a private installation

Only proceed with testnet wallets and an approved test budget. Keep private files outside the repository, back them up securely and preserve them across restarts.

1. Download the [FNN v0.11.0-rc2 portable archive](https://github.com/nervosnetwork/fiber/releases/tag/v0.11.0-rc2) for the host running the nodes. Match its SHA-256 against the table below before extracting `fnn` and `config/testnet/config.yml` under `apps/web/.data/fiber-tools/`. The launcher checks both files again. For existing channels, follow [Move an offline installation](#move-an-offline-installation) instead of creating new identities.

   | Host | Portable archive | SHA-256 of the archive |
   | --- | --- | --- |
   | Apple Silicon | `fnn_v0.11.0-rc2-aarch64-darwin-portable.tar.gz` | `07b07130bb680dcf5152577b15d944bc6b88e4f2170650666dfadeeed6d569fc` |
   | Linux x86-64 | `fnn_v0.11.0-rc2-x86_64-linux-portable.tar.gz` | `5113a9174b7c92fcfb2bd4aaf36beb408954aa3e9266ab63592f5eb6bf98c7b3` |
   | Linux ARM64 | `fnn_v0.11.0-rc2-aarch64-linux-portable.tar.gz` | `5f5b21557c8be1ee873ccc99b11dab4d969a80410d8b9bf82466ed15d6bce1b4` |

2. Prepare a fresh, absolute node directory path and an owner-only file containing a random 32-byte secret in lowercase hex. Run `pnpm fiber:setup --profile full --directory "$NODE_DIR" < "$PASSWORD_FILE"` in a dedicated terminal. The supervisor creates isolated nodes. Use the same directory and password with `--restart` for subsequent starts. The optional `pair` profile creates only the probe identities. A new full profile has different identities and requires a fresh probe.
3. Set `QUORATE_POSTGRES` to a dedicated private PostgreSQL URL. Set `QUORATE_VENUE`, `QUORATE_KICKOFF` and `QUORATE_CLOSE` for one approved slot. Provide future UTC timestamps ending in Z, with closing before kickoff. Run `pnpm fiber:profile "$NODE_DIR"` once. This inspects node identities and prints public testnet funding addresses. Keep `profile.json`, `access.json` and the password file private. Give each tester only their own access code through a secure channel.
4. Independently verify addresses and the chain before funding. Using the [tagged FNN instructions](https://github.com/nervosnetwork/fiber/blob/v0.11.0-rc2/README.md) and [channel RPC reference](https://github.com/nervosnetwork/fiber/blob/v0.11.0-rc2/crates/fiber-lib/src/rpc/README.md), arrange test CKB and open one private, bidirectional native channel per player with V. The setup command does neither. The default loopback RPC ports are 18000 for V, then 18002 through 18020 for P01 through P10. Each P2P port is one higher. Keep RPC private. The app expects zero-fee direct transfers and a single channel per player.
5. Allow channel reserves, opening fees, the full maximum of 9 per player and reverse capacity for refunds. The probe leaves V with 5.40 more test CKB on the P01 channel. P01 needs enough additional capacity to join after the probe. A channel balance in one direction cannot substitute for spendable balance in the other.

### Move an offline installation

Keep one live copy of each identity. Pause new bookings, settle outstanding attempts, verify no channel locks remain, then stop the web service, workers and nodes. Disable automatic restarts on the source. Never start two copies of a channel or put a stale backup back online after newer commitments have been signed. See the [Fiber release warnings](https://github.com/nervosnetwork/fiber/releases/tag/v0.11.0-rc2).

Transfer the complete offline node directory, including `testnet.json`, each identity, configuration, `fiber/store` and channel records, over a private connection. Preserve owner-only permissions and hard links. Compare file digests on both hosts before starting anything. Use a [PostgreSQL logical dump and restore](https://www.postgresql.org/docs/current/backup-dump.html) to preserve the payment journal and probe history. Preserve the original profile, role assignments and approval origins. Keep device keys on their owner's device.

For a full installation originally created on Apple Silicon, verify the copy on Linux using the original password and base port.

```sh
pnpm fiber:setup --profile full --directory "$NODE_DIR" --base-port "$ORIGINAL_BASE" \
  --restart --source-platform darwin-arm64 --verify-only < "$PASSWORD_FILE"
```

The source platform authenticates the original manifest. The host always selects its own pinned executable. This command checks the file layout, including each RocksDB pointer and referenced manifest. It does not open wallets, verify channel balances or start any nodes. A missing or invalid store requires the complete offline copy.

Once verified, remove only `--verify-only` to start the nodes. Keep `--source-platform darwin-arm64` on future restarts of that copy. For an installation created on Linux the original values are `linux-x64` or `linux-arm64`. Reconnect the peers and run `pnpm fiber:check` with the restored profile and journal. Compare channel identities and balances with the last source snapshot before enabling a single worker and reopening the app.

### Open a local channel

Set `QUORATE_FIBER_CONFIG` to the absolute path of the private profile. The channel command works with either a pair or a full installation. Only the full installation supports group bookings. With the standard ports, check P01 and preview a channel funded with 300 test CKB from the player and 150 from the venue.

```sh
pnpm fiber:channel status P01
pnpm fiber:channel open P01 300 150 18001
```

Both commands are read-only. The final number is the venue's peer port. Check that the pair is empty, the two nodes are the intended testnet identities and each wallet has enough spendable on-chain CKB for its contribution, fees and change. The pinned release reserves 100 test CKB on each side in this configuration, leaving 200 and 50 respectively for payments. The command caps the combined contribution at 1,000 test CKB per channel.

**The following command commits test CKB on-chain.** Submit once per approved pair. The separate payment worker and web app can remain off during setup.

```sh
pnpm fiber:channel open P01 300 150 18001 --submit
pnpm fiber:channel status P01
```

Wait for `phase` to reach `ready` and `connected` to be true. An accepted request still needs chain confirmations. Preserve the `.channel` files next to the profile. If a response is delayed or lost, inspect both nodes and those records before continuing. Never delete submission markers to retry. Keep the same amounts and port when resuming an interrupted acceptance. Use P02 through P10 only after the first channel passes the two-way test. With a single spendable venue cell, wait for each funding transaction to confirm before starting another.

## Activate only for an authorised run

Set `QUORATE_FIBER_CONFIG` to the absolute path of the owner-only `profile.json`. Scope `QUORATE_ENABLE_TESTNET=1` to each approved operator command. A private browser run also requires activation on an isolated web server bound to loopback. For example, after a production build use `QUORATE_ENABLE_TESTNET=1 pnpm --dir apps/web exec next start -H 127.0.0.1 -p 5267`. Leave both settings unset on the ordinary development server and any public site. Neither setting is a public Next.js variable.

- **The probe moves test funds.** `pnpm fiber:probe --approve-7.20-and-1.80` uses P01 and V. It holds and cancels 7.20, settles a separate 7.20, then returns 1.80. It checks corresponding payer and recipient results, deltas and cleared capacity. If interrupted, resume with the same command, database and identities. A completed probe is stored and reused. A replaced channel requires fresh verification with a new isolated profile.
- `pnpm fiber:check` validates the full channel set and existing probe. It sends no payments. `pnpm fiber:worker` runs the recovery and deadline loop. Keep it running while any obligations remain open. Start the web app separately with `pnpm dev` or its production start command.
- The worker requires an observed probe and channel checks before opening admission. Never use a synthetic completion flag to enable a real run. Keep each deployment and its credentials isolated from other reviewers. A stale worker pauses new commitments.

## Walk through a booking

P01 publishes the configured slot, copies the link and can also join. The other players open it in separate browser profiles. A player can join in the two hours before the close deadline, leave before close and rejoin after the old holds clear. For the 9.00 maximum the steps are 7.20, 0.80 and 1.00. Only fully verified reservations qualify. P01 can close early or the worker closes at the deadline. The venue profile V separately accepts or declines a funded booking.

Use a distinct slot for each scenario. The reservation key prevents a second invitation for the same venue and kickoff. Preserve the original keys, database and node bindings when scheduling another slot.

| Scenario | Expected result before fees |
| --- | --- |
| Seven limits of 9.00 and three of 7.20 | 24 holds, 10 payments totalling 72.00 and 14 releases totalling 12.60 |
| Same group without the tenth | 23 releases totalling 77.40, no debit or reverse transfer |
| Eight booked at 9.00, two new players at 7.20 | The ninth waits. After both pay, V confirms the pair. Each earlier player requests 1.80 back. The venue keeps 72.00 |
| One of the pair fails | The existing eight keep their places. Any collected payment for the failed admission becomes a claim |
| Venue declines after collection | Each payer can request their verified principal back |

## Inspect and recover

Each game has a private receipt. Check the original hash, sender and receiver states, fee, last observation and venue reference. A release clears an uncollected hold. A repayment needs a fresh invoice from the recipient. An offline recipient remains owed until verified. The venue receives aggregate totals and individual transfer evidence. A payment acknowledgement alone cannot produce a booked place.

PostgreSQL stores active decisions and pending work in `q_games`, append-only revisions in `q_journal`, successful movements in `q_payments` and their two sides in `q_postings`. The two-way check is stored separately in `q_probes`. Never publish database dumps, invoice material, access codes, grant hashes or encryption keys.

On a timeout, keep the original database and restart the worker against the same nodes. It checks the original hash before proceeding. An uncertain send never gets a second automatic debit. Investigate unresolved sender or recipient states with both wallet operators. Avoid wiping the database or changing the secret while there is outstanding exposure. Before shutting down, reconcile every payment and claim, stop the worker and web server, then remove the activation setting.
