# F30 · Restore a testnet spare

This private check uses two separate team pools on the same PostgreSQL database. It keeps the exhausted primary stopped. It briefly holds 7.20 test CKB in each direction on the spare’s P01 channel, one hold at a time. The driver only creates hold invoices and cancels them. It has no settlement step. The earlier [two-way probe](maintenance.md#before-enrolling-a-pool) remains intact.

## Preparation

1. Keep the primary's original signed grant, retired runs and budget records. Stop its maintenance authority. Set `QUORATE_PRIMARY_POOL` to its 64-character lowercase pool ID. The report shows the UTC day that reached the limit and whether it is today. A prior day's refusal does not count against today's budget. This tool never resets a budget or reactivates the primary.
2. Follow [private pool setup](maintenance.md#before-enrolling-a-pool) for a new spare. Use different channels, participants, venue key and practice resource, separate codes for all ten managed players, and a passing probe. Keep the booking worker running on the spare. Keep all public traffic, user wallets and other maintenance jobs off both pools. Apply the schema migration before planning.
3. Sign the spare's real post-probe balances. Require at least 36 test CKB outbound and 18 in reverse per channel. P01 needs less than 25.20 in reverse for a 7.20 hold to leave less than 18. For instance, 23.40 leaves 16.20. The signed grant must include `"spare":"F30-hold-v1"`, `"scenarios":["A"]`, `"independent":null` and room for one 72 test CKB reset. Omit `rehearsal`. To run [F28](maintenance-abandon.md) afterwards, also sign `"abandon":"F28-v1"` and allow enough time. The spare remains closed to bookings until verification.
4. Set `QUORATE_ENABLE_TESTNET=1`. Keep the private profile, signed grant, pinned operator key and logs local. Use the same files and database throughout the check.

## Operator commands

- `node apps/web/server/maintenance/spare.ts plan` reads the original daily limit, the spare's budget, historical probe evidence and all ten current channel pairs. A fresh candidate queues until the drill completes.
- `QUORATE_ENABLE_MAINTENANCE=1 node apps/web/server/maintenance/spare.ts --apply` records two new payment hashes and the authority in PostgreSQL. It sends V → P01 first. Both wallets must agree that the hold is committed. The operator sees the queue and the reduced reverse balance in shannons. Cancellation requires the sender to report Failed and the receiver Cancelled, with zero fees, no remaining locks and both balances restored. A fresh P01 → V canary repeats these checks. The driver reads back both releases, verifies the original probe and checks every channel before admitting the spare.
- `node apps/web/server/maintenance/spare.ts audit` rechecks the journal, releases, balances and current availability without sending. Only a ready spare may be selected. A later booking can temporarily make the pool unavailable.
- `QUORATE_ENABLE_MAINTENANCE=1 node apps/web/server/maintenance/spare.ts --release` handles an interrupted hold without starting a new transfer or reopening the pool. It checks only the original signed plan's pending hash for cancellation and works after the operator stops the pool. Missing or contradictory evidence keeps the pool closed.

After an interruption, inspect the original hashes. Repeat the identical apply command to continue under the same valid authority and UTC day. A recorded send is never sent again. Use release-only recovery if the authority expired or the check must stop. Do not replace a payment, change a signed balance, advance a clock or delete history to clear a queue.

## Offline checks

Run `node --test tests/maintenance-spare.integration.ts` with temporary PostgreSQL and simulated wallets. The tests cover a daily refusal, a reverse shortage, queue and spare selection, lost replies, operator stop, journal integrity and restart. Live evidence requires the actual testnet profiles and both wallets' observations.

## Testnet record

On 15 December 2026, the original pool was stopped at 26 of 26 charged resets and 1,872.00 of 1,872.00 test CKB for the UTC day. A further full run had no budget. The spare had a new venue, ten different funded player channels and its own practice resource. The initial selection queued while it awaited verification.

| UTC | Both endpoints on Fiber testnet | Admission |
| --- | --- | --- |
| 20:58:26.903 | V held 7.20 for P01. Available reverse capacity fell from 23.40 to 16.20, below 18.00. | Queued |
| 20:58:27.224 | V reported Failed and P01 reported Cancelled. The reverse balance recovered to 23.40. | Queued |
| 20:58:27.623 | P01 held 7.20 for V under a new hash. | Queued |
| 20:58:27.958 | P01 reported Failed and V reported Cancelled. Both balances returned to baseline. | Queued |
| 20:58:27.985 | The journal recorded the final check of the probe and all ten channels. | Spare ready |

Both cancelled holds cost zero in fees. The read-only audit selected the spare and left the primary stopped. These were deliberate cancellations. The test did not pay a new booking, restore the primary's spending allowance or reopen the public site.
