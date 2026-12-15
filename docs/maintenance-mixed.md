# F29 independent payer rehearsal

Use a dedicated local Fiber testnet practice pool. A successful run collects 72.00 test CKB, releases 12.60 of unused holds and returns 64.80 to the nine team wallets through maintenance. The venue keeps P10’s 7.20. The booking, its original receipts and its journal stay intact. Maintenance transfers are separate from customer refunds.

## Scope and signatures

1. Complete the [private pool setup](maintenance.md#before-enrolling-a-pool), migrations, channel checks and two-way canary. Keep `pnpm fiber:worker` running. Keep other maintenance jobs off this pool throughout the run.
2. Use individual codes, a static operator calendar with `practice: true`, fresh test identities and an independent [P10 signer](../apps/web/server/signer/README.md). Set `walletOrigin` to the loopback signer. Give the app only P10’s restricted gateway. Exclude other users, phone and device profiles, shared logins, standing approvals, substitute players and real inventory. P10’s channel needs 7.20 of spendable outbound liquidity.
3. For a short fixture, leave more than two minutes and less than two hours until the booking deadline at reservation time. Allow time for the owner to approve. Set kickoff at least three minutes after that deadline and the calendar end after kickoff. Keep the grant valid for more than five minutes after kickoff and through the final audit. Use actual UTC timestamps.
4. Set the private paths `QUORATE_FIBER_CONFIG`, `QUORATE_POOL_OPERATOR` and `QUORATE_POOL_MANIFEST` and pin `QUORATE_POOL_OPERATOR_SHA256` as in the pool setup. Use only scenario `A`, set `independent` to `P10`, and list P01 through P09 in order. Omit `rehearsal`, `abandon` and `spare`. A single successful rehearsal needs one available reset and 6480000000 shannons of unspent maintenance allowance that UTC day. Respect existing limits and identity bindings.
5. Use Node 24 from the repository root. The commands below use `node apps/web/server/maintenance/mixed.ts` followed by the indicated arguments. Keep all signed files and output private. Use absolute paths to owner-only regular files outside the repository. Leave the operator’s Ed25519 private key offline.

Run `terms` to review the exact grant digest, fixture, team, P10 identity, actions and fee limit. P01 through P07 each allow 9.00 and P08 and P09 each allow 7.20. These nine players authorise at most 77.40 of holds. If approved, sign the UTF-8 bytes from [bookingBytes](../apps/web/server/maintenance/mixed-authority.ts), preserving property order. The input is `quorate-mixed-booking-v1`, a newline and the compact JSON terms, with no trailing newline. Store the original object under `terms` and its base64 signature under `signature` in `QUORATE_F29_BOOKING`. This ticket authorises one practice booking. P10 still has to join and approve in the separate wallet.

## Invalid grant checks

Make three independent copies of the valid manifest. Apply only the change in each row. Sign each changed manifest offline with [signedBytes](../apps/web/server/maintenance/authority.ts). In the file at `QUORATE_F29_NEGATIVES`, use the three row names as keys, each containing its own `manifest` and base64 `signature`. Keep the original grant configured.

| Trial | Single change | Expected refusal |
| --- | --- | --- |
| `destination` | Replace the first channel’s `key` with P10’s compressed public key | `INVALID_CHANNEL` |
| `chain` | Set `chain` to `0x` followed by 64 zeros | `INACTIVE_GRANT` |
| `stale` | Move both ordered validity timestamps into the past | `INACTIVE_GRANT` |

Run `negative`. It checks the original grant and reads the passing canary, then invokes the maintenance planner with database and wallet access blocked and counted for each changed grant. Require `refused-before-dispatch`, the three expected refusals and zero accesses per trial. A signature failure invalidates the check.

## Run and verify

Only write commands accept `--apply`. They also require `QUORATE_ENABLE_TESTNET=1` and `QUORATE_ENABLE_MAINTENANCE=1`. They can move test assets.

| Arguments | Action |
| --- | --- |
| `prepare --apply` | Reserve the configured fixture, grant the practice slot and submit the nine signed team limits. Keep the returned game ID. Resume the same command if still waiting. |
| Owner action | Open `/dashboard/testnet/<game>` as P10. Review the fixture, join for 7.20 and review the exact invoice in the independent wallet. The CLI cannot approve it. |
| `advance --apply` | After approval, close only with ten eligible players and fresh holds. Confirm the funded practice reservation. Repeat while waiting for the worker. A pending decision requires owner action. |
| `plan` | Wait through actual kickoff and worker processing. Require nine targets, `controlled` 6480000000, `excluded` 720000000, `gross` 7200000000 and `released` 1260000000. Amounts are shannons. |
| `recycle --apply` | Freeze the receipt and journal digests and process the approved returns. Resume with the identical ticket and grant if still reconciling. |
| `audit` | Require `retired` and nine verified credits. Check zero fees, original receipts, both sides of the controlled channels and the independent 7.20 balance change. Save the private result alongside the negative check. |

On refusal, expiry, a changed balance or an unresolved payment, keep the original records and payment worker available for recovery. Do not issue a replacement approval on the owner’s behalf, change the clock, clear bindings or reset a budget. Review any fenced run before operating the pool again.

Run `node --test tests/maintenance-mixed.integration.ts` for isolated PostgreSQL checks with simulated wallets. A live rehearsal needs its own operator and wallet approvals and its own evidence.

## Testnet record

On 15 December 2026 an isolated practice pool used nine operator-managed wallets and a separate test P10 node with its own RPC credentials, gateway and browser approval key. The test ran on a Mac in a fresh Chromium profile at a 390 × 844 viewport. It did not pair a physical phone or block a real pitch.

Three signed variations of the live grant ran through the worker before the valid booking. The destination trial substituted the excluded P10 key for a managed destination. The other trials changed only the chain or validity window. The worker rejected all three with zero database or wallet calls inside the trial.

The valid run paused for P10. The browser approved one 7.20 test CKB invoice at 21:00:12 UTC. The decision survived a reload. Both endpoints accounted for 24 booking hashes, with ten shares paid (72.00) and fourteen unused holds released (12.60). The maintenance plan remained unavailable while admissions were open.

At kickoff (21:07:45.540 UTC) the worker closed admissions. Nine managed players each received a 7.20 maintenance credit, totalling 64.80. The verified credit hashes had digest prefix `01fb77de8ec0`. P10 received no maintenance credit and the venue retained P10's 7.20. The original booking still showed 72.00, with no player refund. The 33 booking and maintenance hashes were distinct and all fees were zero.

The audit matched the approval, both endpoints, the original journal and all nine credits. A second recycle and another read-only audit returned identical results. The budget check rejected even one shannon above the 64.80 allowance. The operator stopped the grant after confirming zero unresolved transfers. This was a single-run pool with 104.60 to 110.00 available per managed payer after the probe. The reusable spare was provisioned separately to the 180.00 target.
