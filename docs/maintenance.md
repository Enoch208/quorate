# Private test pool operations

The operator runs this tool separately from the booking worker. It is off by default. Never use a customer wallet, a commercial calendar, the phone profile or the normal workspace for this task. The test suite uses temporary PostgreSQL databases and in-memory wallets. Passing it does not certify a live fleet.

## Before enrolling a pool

1. Provision a dedicated testnet practice profile with a unique venue, practice resource, payer keys, direct channels and database pool identifier. Keep a second independently approved pool available. Target 180 spendable test CKB per payer and at least 18 in reverse on each channel. The worker rejects outbound balances below 36. There must be no pending holds or other games. Run the usual payment worker and verify a two-way canary before enrolling.
2. Record both endpoint balances after the canary. Review the chain, key, channel ID and funding outpoint of every controlled participant. Use the SHA-256 of the exact passing `q_probes.data` string as `canary`. Review the original probe evidence before approving that digest. A new probe or channel needs a fresh review. Do not use credentials, preimages or invoice content in the manifest.
3. Produce an offline Ed25519 signature over the UTF-8 bytes from [signedBytes](../apps/web/server/maintenance/authority.ts). The private operator key stays off the worker. The file holds a `manifest` conforming to the exported `Manifest` type and a base64 `signature`. Preserve JSON property order. Use the exact testnet chain hash, native CKB, Fibt, purpose `isolated-team-test`, epoch milliseconds for validity and ordered P01 through P10 channels. Represent amounts as decimal strings in shannons. Start with a short validity window and a small explicit budget. Hard limits are 100 resets and 7,200 test CKB per pool per UTC day, 72 per run and 9 per payer.
4. For an independently approved P10 on an isolated local wallet, permit A only, set `independent` to `P10` and include only P01 through P09 in the channel list. P10 receives no maintenance transfer. The 7.20 remaining at the venue belongs to that independent payment. Device, phone, standing-authority, P11 and real venue profiles are ineligible.
5. Store the dedicated profile, trusted public PEM and signed envelope in owner-only files. Set `QUORATE_FIBER_CONFIG`, `QUORATE_POOL_OPERATOR` and `QUORATE_POOL_MANIFEST` to those paths. Pin `QUORATE_POOL_OPERATOR_SHA256` separately to the lowercase SHA-256 hex of the trimmed public PEM. Apply the database migration before the first read. Keep all files and logs private.

## Operate one run

`pnpm fiber:maintenance` defaults to a read-only plan. Run `pnpm fiber:maintenance health A` against each candidate pool. If unavailable, choose a healthy spare or queue the request. The private `selectPool` helper returns the first ready pool or an explicit queue result. The actual lease rechecks the selected pool. Never substitute a simulated payment.

Only for an approved rehearsal, enable both `QUORATE_ENABLE_TESTNET=1` and `QUORATE_ENABLE_MAINTENANCE=1` in the dedicated worker environment. Keep `pnpm fiber:worker` running. The commands below describe actions that can move test funds.

| Command | Effect |
| --- | --- |
| `pnpm fiber:maintenance start --apply A REQUEST_ID` | Enrol and lease the pool. Publish a fresh private practice invitation. Repeating the same request ID returns the same run. Use 12–80 letters, digits, underscores or hyphens. |
| `pnpm fiber:maintenance plan` | Inspect readiness to seal and the proposed controlled principal in shannons. |
| `pnpm fiber:maintenance apply --apply` | Process one step, at most one maintenance payment. |
| `pnpm fiber:maintenance worker --apply` | Poll every five seconds, advancing promptly after a verified transfer. It never creates a run. |
| `pnpm fiber:maintenance receipt RUN_ID` | Read the preserved business evidence and separate maintenance proofs. |
| `pnpm fiber:maintenance stop --apply` | Stop new intake and maintenance dispatch. Keep the booking worker running to reconcile committed obligations. |

Opening the invitation does not reserve funds. The unpublished lease expires after 60 seconds. Publication sets a ten-minute funding deadline and kickoff in 30 minutes. V must block the practice calendar and grant the slot before anyone joins. Obtain each required approval, have P01 close the group and have V confirm each successful booking or amendment. Uncommitted holds at cutoff require verified releases. Closing a browser never cancels a committed decision.

| Scenario | Approved rehearsal | Separate maintenance |
| --- | --- | --- |
| A | P01–P07 set 9.00 and P08–P10 set 7.20. Verify 72 collected and 12.60 released. | 72.00 for a controlled roster or 64.80 with independent P10 |
| A0 | Omit P10. Verify 77.40 released and no payment. | Zero |
| B or C | Book P01–P08 at 9.00 each. Admit P09 and P10 at 7.20. Verify eight business repayments of 1.80 each. | 72.00 once every claim is resolved |

## Recovery and handover

Wait for closed admissions, terminal inventory and matching hold, payment and repayment evidence. A pending claim blocks reuse. The worker seals the receipt, reserves the daily principal and records unique maintenance attempts in a separate journal before sending. It never changes the booking receipt. Direct fees must be zero. A transfer needs both sender Success and receiver Paid, followed by the original spendable baseline with no holds.

After an interruption, resume the same worker with the same approved grant. A 90-second dispatch lease protects recovery. Investigate any unresolved result after 60 seconds. Observe the original hash on both endpoints. Never replace an unknown payment, erase the journal, roll back the database or close a channel to conceal a mismatch. A blocked claim, changed source, expired grant or crossed UTC dispatch budget requires operator review. Leave the pool fenced and route to a verified spare. The worker provides no manual override to relabel a payment as paid.

Check the payment worker, deadlines, liabilities, signed authority, budget, channel directions and latest rotation every day. Review warnings below 90 outbound, at 80 percent budget use or within 48 hours of grant expiry. Record successful canary evidence, operator and backup, time, manifest revision, run ID and verified receipts in the private handover. Drain obligations before planned shutdown. Use the stop command and revoke access. Reopening a stopped idle pool requires a higher signed revision.

Run `node --test tests/maintenance.test.ts tests/maintenance.integration.ts` for offline checks. Before unattended use, repeat F26–F30 on the intended fleet, including real-time deadline recovery and spare failover. The CLI does not provision channels, authorise grants, send alerts or expose a public queue.

## Dedicated F26 and F27 rehearsal

Use an isolated, empty practice pool. Give the regular payment worker the same profile, and keep the separate maintenance worker stopped for this series. Require all ten team-controlled players, individual codes, a verified two-way probe, no shared-login digest, no independent wallet and no customer traffic. Add the signed field `"rehearsal": "F26-F30-v1"` only for a deliberate full rehearsal. Permit exactly A, A0 and B. A daily count of 26 and principal of `187200000000` shannons cover all 26 paid resets and demonstrate the budget fence if completed in one UTC day. Ensure the authority lasts through the run.

This signature and an explicit apply command authorise the private driver to act as the test venue, captain and test payers. The driver creates 25 A bookings, an unfilled A0 and B with all eight repayments. Each test uses its own one-minute future practice interval. Once all ten players are booked and every obligation is settled, the driver explicitly closes practice admissions through the booking engine. It records this decision and uses the actual server time.

1. Run `node apps/web/server/maintenance/rehearse.ts plan` to inspect health, pending work and the daily budget. The default mode is read-only.
2. Run `node apps/web/server/maintenance/rehearse.ts --apply 1` only with both write flags and the dedicated rehearsal grant. The first run deliberately discards the seventh maintenance send reply after dispatch. It exits with `restart-required` and retains the original hash.
3. Restart with the identical command. The driver queries the seventh payment, finishes the original ten credits and stops after fixture one. Check the original receipt, journal digest and before/after endpoint snapshots.
4. Run `node apps/web/server/maintenance/rehearse.ts --apply` to continue to fixture 27, or supply a smaller final fixture number to pause earlier. SIGINT and SIGTERM request a pause between steps. The payment worker keeps reconciling approved operations. Resume with the same signed profile. Investigate any interrupted or quarantined result before continuing.
5. Run `node apps/web/server/maintenance/rehearse.ts audit` to verify retired fixtures, including the preserved booking journal, business postings, distinct payment hashes, both endpoint receipts and restored balances. Keep the JSON output private. A completed series verifies 260 maintenance credits totalling 1,872 test CKB. This does not exercise a browser-controlled P10, a real-time 48-hour idle interval or an independent spare. Those need separate F28–F30 checks.

The offline regression is `node --test tests/maintenance-rehearsal.integration.ts`. It uses synthetic keys and disposable storage. It cannot certify a real network run.

## Testnet record

On 15 December 2026 one team-controlled testnet pool ran all 27 fixtures in order. The 25 full bookings each collected 72.00. The unfilled game released every hold. The late admission collected 86.40 and paid eight separate 1.80 returns. The table shows test CKB per fixture.

| Scenario | Runs | Collected | Released unused | Paid back to players | Maintenance after close |
| --- | ---: | ---: | ---: | ---: | ---: |
| Ten players | 25 | 72.00 | 12.60 | 0.00 | 72.00 |
| Unfilled | 1 | 0.00 | 77.40 | 0.00 | 0.00 |
| Eight players plus two | 1 | 86.40 | 0.00 | 14.40 | 72.00 |

The first maintenance run discarded the seventh send reply after six verified credits. The restarted process looked up the same hash and finished the original ten credits. Two further attempts to process completion found no work. All before and after snapshots matched the original balances. The business journals and receipts stayed unchanged through maintenance.

The managed wallet audit rechecked 657 booking, release and repayment attempts. Separately, 260 distinct maintenance hashes showed payer Success, receiver Paid and zero fees. Their principal totalled 1,872.00. At that point the budget had no runs or principal left. Health returned a queue with DAILY_LIMIT. The operator stopped the dedicated grant and worker. A second read-only audit still verified all 260 original payments.

To repeat the evidence checks with an authorised private profile, run `pnpm fiber:rehearse audit` and `QUORATE_ENABLE_TESTNET=1 node apps/web/server/device/audit.ts --managed`. Both commands query the existing wallet records. Keep results private. A missing receipt, unreachable wallet or conflicting status must be investigated against its original hash.

## Recovery checks

The follow-up runs on 15 December 2026 used dedicated Fiber testnet channels and practice slots. Keep the operator's original receipts, private node configuration and signed grants outside the repository.

| Scenario | How to repeat it | Verified result |
| --- | --- | --- |
| F30 | [Restore a spare](maintenance-spare.md#testnet-record) before using it for F28 | The exhausted primary stayed stopped. The spare queued below 18.00 in reverse and passed two cancelled holds before selection. |
| F28 | [Abandon bookings](maintenance-abandon.md#testnet-record) on the verified spare | The unused quote expired. The pending booking collected zero and the committed booking collected 72.00. Ten maintenance credits restored the pool. |
| F29 | [Approve one independent payment](maintenance-mixed.md#testnet-record) on a separate pool | Three invalid grants failed before dispatch. Nine maintenance credits restored 64.80. The venue retained the separate 7.20 share. |

The F28 and F29 audits covered 51 original booking hashes and 19 maintenance hashes across three games. Both grants were stopped with zero remaining channel locks after verification. Maintenance credits replenish team test balances and never count as player refunds. Public unattended operation remains disabled. A physical phone, a commercial venue and a reviewer deployment each require separate verification.
