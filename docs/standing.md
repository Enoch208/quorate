# Weekly auto-join on Fiber testnet

This is an opt-in **managed wallet** for a private football pilot. The browser signs a six-week spending instruction. A separate payment worker can then send a payment when the browser is closed. Its operator can access the dedicated test balance. A signed weekly limit is enforced by the software and does not limit what someone with the underlying Fiber node credentials could do.

The regular dashboard, practice role switcher and independent phone wallet never turn on automatic payments. P10 continues to approve each debit in its own wallet. Only one dedicated player from P02 through P09 can enrol per private configuration. Merges, late entry, substitutes, reduced prices and pool maintenance are outside this authority.

Use a fresh managed wallet for the weekly player. Keep all registrations for a wallet in the same PostgreSQL database. The weekly and demo registries check one another there, including when both receive an enrolment request at the same time. Stopping a demo or revoking a schedule preserves its wallet history. Separate databases cannot detect reuse.

## Enrol a dedicated test account

1. Prepare a separate [testnet installation](fiber-testnet.md#prepare-a-private-installation) with its own random profile key, distinct access codes and a limited test balance. Use a calendar-backed standard slot or the venue console. Do not use a shared practice login. Run the normal two-way probe on the underlying P01 and venue channel before preparing the profile. Never enrol a wallet used in another active profile.
2. Keep private files outside the checkout. Set `QUORATE_FIBER_CONFIG` to the original private file. Choose a new directory with a private parent. Reserve a stable loopback address or a dedicated HTTPS origin. The operator must keep the original profile and the agent files away from the web process.
3. Run the following commands from the repository root. These example commands use a production build. Stop the registration preview before starting the enrolled web server.

```sh
umask 077
DIR="$HOME/.local/share/quorate-weekly/p02"
mkdir -p "$(dirname "$DIR")"
pnpm fiber:standing prepare "$DIR" P02 http://127.0.0.1:5293
pnpm build
QUORATE_ENABLE_TESTNET=1 QUORATE_FIBER_CONFIG="$DIR/registration.json" \
  pnpm --dir apps/web exec next start -H 127.0.0.1 -p 5293
```

4. The owner opens [Weekly football](http://127.0.0.1:5293/dashboard/testnet), connects with the P02 code and chooses **Create approval key**. The encrypted connection or loopback address, exact port and browser profile must stay the same. The browser stores a non-exportable P-256 signing key in IndexedDB. Save only the displayed **public** approval key in `$DIR/public-key`. Verify its source with the owner.
5. Stop the preview. Pin the key and validate the worker. A failed check means the profile is unavailable. Do not substitute another node or another approval key.

```sh
pnpm fiber:standing register "$DIR" "$DIR/public-key"
export QUORATE_ENABLE_TESTNET=1 QUORATE_FIBER_CONFIG="$DIR/profile.json"
QUORATE_STANDING_NODE="$DIR/private-node.json" pnpm fiber:check
QUORATE_STANDING_NODE="$DIR/private-node.json" pnpm fiber:worker
```

6. In a separate terminal start the web app with `QUORATE_ENABLE_TESTNET=1`, the enrolled `QUORATE_FIBER_CONFIG` and the same origin. Leave `QUORATE_STANDING_NODE` unset. Restrict access to the private RPC and database. A path split alone does not isolate two processes running as the same OS user. The web profile still contains credentials for the other prepared accounts.
7. Publish the invitation as captain. The venue operator blocks the calendar and grants the slot. In the enrolled browser open that invitation, expand **Weekly football** and review the venue, dates, time zone, cutoff, funded headcounts, per-game maximum, monthly gross cap and worst-case total. Select **Auto-join under my limits** only on the dedicated account. Confirm with the access code and browser signature. Creating the key alone never authorises a payment.

## Use the managed wallet from a phone

Reserve a dedicated HTTPS origin on the private network when you run `prepare`. Use the same hostname, port and normal browser profile through registration, signing and recovery. This gateway accepts only the enrolled player. Keep the operator and captain desks on loopback.

1. Start a production build on loopback. Create a mode-600 settings file for `pnpm fiber:phone` with the private interface in `bind`, absolute TLS certificate and private key paths in `certificate` and `key`, and the loopback port in `webPort`. Set `profiles` to an array containing only the absolute path to `registration.json`. Omit `signerPort`. Never pass `QUORATE_STANDING_NODE` to the gateway or web app.
2. Run `QUORATE_ENABLE_TESTNET=1 pnpm fiber:phone "$PHONE_FILE"`. On the phone open `/dashboard/testnet` at that HTTPS origin. Use the weekly code and select **Create approval key**. Verify the displayed public key separately on the operator machine. Keep the signing key on the phone.
3. Stop the preview, register the public key and check the worker as above. Change the single path in `profiles` to `profile.json` and restart the gateway at the same origin. The registration preview cannot submit payments or schedules.
4. The captain publishes an invitation. Open its `/dashboard/testnet/<game-id>` path at the private weekly origin. Check the registered key and venue before signing. Closing the tab leaves the worker responsible for eligible reservations. The host, database and Fiber nodes must stay available. Reopen the same URL to review the receipt, claim a refund or change the schedule.

To exercise this path locally, point `QUORATE_TEST_WEB_PORT` at a loopback production build and run `pnpm test:weekly-browser`. It uses OpenSSL, Chromium, WebKit, a temporary PostgreSQL cluster and simulated wallets. The test creates a disposable key, signs a schedule, closes the tab, completes a practice game and returns to claim a refund. No real venue or phone is involved.

## What the worker can do

- Match the signed captain, venue, field, counterparty, network, six local dates, kickoff window and 72 test CKB total. Reserve only after the venue grants the slot, inside the final two hours before the deadline. The inbox previews a matching rule up to 24 hours before its run when the invitation exists early enough. A late approval can run immediately.
- Reserve one occurrence per date. Count outstanding and uncertain amounts against gross limits. A refund never restores debit permission. Direct fees must be zero. A lower allowed tier may fit the remaining budget. Overlaps and ambiguous eligible games block automatic entry.
- Bind each staged invoice to its occurrence, bundle of hashes, game revision, roster, payment identities and venue lease. The worker rechecks the registered signature, current revision, budget, worker heartbeat, lease and one-use trigger immediately before sending. Trigger lifetime is at most 15 seconds. An unavailable authority stops new dispatch.
- Require new signed approval for changes, including pausing, resuming, skipping, restoring and revoking. A change releases uncommitted automatic holds from the old revision. Leaving a submitted game does not authorise another attempt on that date. The worker finishes reconciliation after the collection decision. Revocation cannot reverse a completed charge.
- Show the owner's signed receipt and **Agent history**. Download the private JSON statement from that section. It includes past signed terms, reasons, occurrence limits and separate held, unverified, paid, released, owed and received amounts. Treat this file as private. Do not post it in an issue.

For an interruption, restore the same profile, database and worker journal. Reconcile the original hash on both wallets before deciding whether money moved. If the approval key is lost, stop new dispatch and inspect existing obligations with the operator. Preserve the journal and funding identities. Never enrol a replacement key as authority for old transfers.

## Read-only verification

Run `pnpm fiber:standing status` with `QUORATE_FIBER_CONFIG` pointing to `registration.json` before pinning or `profile.json` after pinning. This reads the local journal without the private node, a testnet flag or a wallet connection. It prints the player role, approval state, worker heartbeat and two counts.

| Approval | What to do |
| --- | --- |
| `key-required` | Create the approval key in the owner's browser and register the public key. |
| `signature-required` | Open the invitation on that same origin and review the six dates before signing. |
| `active` | The signature matches the registered rule. Check the worker, venue hold, timing and remaining limits separately. |
| `paused`, `revoked` or `expired` | New automatic payments are blocked. Keep reconciling previous attempts. |
| `wallet-conflict` or `unverified` | Check the enrolled profile, original key and payment history before continuing. Preserve the existing records. |

`workerOnline` requires a ready heartbeat in the last 45 seconds. `occurrences` counts reserved game dates across all revisions. `dispatches` counts attempted invoice payments, which can include several slices for one game. Neither count confirms settlement.

After completing all outstanding claims, run `QUORATE_STANDING_NODE="$DIR/private-node.json" pnpm fiber:audit` in the worker environment with the same enrolled profile and testnet flag. For a standard prepared profile, omit the private standing node. Independent device profiles use `pnpm fiber:device-audit` instead.

The managed audit queries both wallets for every recorded attempt and compares the results with the original journal, signed approvals, dispatch records and ledger postings. For an explicitly skipped empty week it checks the signed skip. It also checks that channel peers agree and no transfers remain locked. An unresolved payment, missing evidence or an unsupported empty game stops verification. The audit cannot reconstruct an unrecorded initial balance. Keep before-and-after snapshots separately. The output contains shortened game digests and totals. Keep the underlying journals private.

## Live check

On 15 December 2026, run `bdf5720bf5eb` used a private test profile, team-managed direct channels, a practice calendar and FNN 0.11.0-rc2. A 390-pixel Chromium session enrolled the P02 approval key, signed a 7.20 test CKB game and monthly limit, then closed. The payment worker recorded exactly one automatic P02 dispatch. The other nine accounts used prepared test wallets. The captain and venue actions used the application service.

| Check | Verified result in test CKB |
| --- | --- |
| Eight limits of 9.00 and two of 7.20 | 26 holds totalling 86.40 |
| Confirmed booking | 10 paid shares totalling 72.00 and 16 releases totalling 14.40 |
| Signed revocation then venue cancellation | 10 verified payments back totalling 72.00 |
| Reconciliation | 36 unique hashes checked at both endpoints, 20 paid ledger entries, 10 starting balances restored and no outstanding locks |

The operator stopped the test worker after revocation. No real pitch was booked. This run demonstrates one managed automatic payment. Both six-week scenarios, including a failed final week, use a controlled clock and simulated wallets in [the integration suite](../tests/standing.integration.ts). The [maintenance fleet](maintenance.md) still needs a separate live rehearsal before operating unattended for reviewers.

## Six-week rehearsal

On 15 December 2026 two further private Fiber testnet runs used six weekly kickoffs with compressed booking windows. The deadline for each set was one hour after setup. These runs did not change system time, wallet clocks or invoice expiration. Each used a different team-managed payer, a separate approval key, an 8.00 game limit and a 24.00 calendar-month budget. The registered browser signed the schedule and a skip for week five, then closed before staff granted the practice slots.

The table shows the scheduled player's gross payments in test CKB before any refunds. Each reference is the first 12 hexadecimal characters of the SHA-256 digest of the corresponding game ID. The full set of attempts includes all participants, verified releases and payments back.

| Week | Successful series | Paid | Short-roster series | Paid |
| --- | --- | ---: | --- | ---: |
| 1 | `052e6531f1a4` | 7.20 | `15936ef43c5e` | 7.20 |
| 2 | `2b75d21933d4` | 8.00 | `31644750aa50` | 8.00 |
| 3 | `72f2a84622c0` | 0.00 | `a7605b74af56` | 0.00 |
| 4 | `d5eaa604a05e` | 0.00 | `9e6eda7b4798` | 0.00 |
| 5 | `4faa7e17ebaf` | 0.00 | `4de7730fcb6b` | 0.00 |
| 6 | `60ab44440126` | 7.20 | `ed2f1d7f4994` | 0.00 |
| **Gross** | **86 hashes** | **22.40** | **75 hashes** | **15.20** |

Each payer had two authorised slices on five dates. The signed skip generated zero attempts. The first run filled the last game. The second had only nine players with insufficient limits for the nine-player split. All ten hold slices released. This exercised a missing participant, not a live wallet outage. Each confirmed practice booking was subsequently cancelled and every payment returned. Both owners revoked their schedules. No test worker remained active for these profiles.

The managed audit rechecked the 161 hashes and both endpoints of every channel. Including the [single delegated booking](#live-check), [fixed-price and mixed-group bookings](fiber-testnet.md#fixed-price-and-mixed-groups), the five configurations covered 15 fixture records and 233 unique hashes. PostgreSQL recorded 94 collected payment legs totalling 576.00 and 76 paid return legs totalling 576.00. The 21 delegated dispatches were a subset of those attempts. All ten channel balances matched the saved starting snapshots at the end of each fixture. These counts describe controlled team rehearsals only.
