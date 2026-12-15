# F28 · Abandoned testnet reservations

This private rehearsal uses an isolated team practice calendar and the regular booking worker. It exercises one unused quote, one uncommitted booking and one committed booking. Each has a separate request and run ID. It creates real testnet holds and payments when explicitly enabled. No commercial slot, phone, independent payer or shared login is eligible.

## Before starting

- Follow [private test pool setup](maintenance.md#before-enrolling-a-pool) for the owner-only profile, operator public key, pinned fingerprint, approved canary and signed manifest. Use a new practice pool or one with every prior game retired and no F28 history. Reuse the original grant and request IDs to resume interrupted work.
- Sign the field `"abandon":"F28-v1"` and allow exactly `"scenarios":["A"]` with `"independent":null`. Omit `rehearsal`. On a new spare, also sign `"spare":"F30-hold-v1"` and finish F30 first. Keep a stopped primary stopped.
- Allow 30 minutes before the grant expires and at least one 72 test CKB reset (`7200000000` shannons) within the existing UTC daily budget. The signed authority covers the practice venue, captain and ten prepared team payers. P01 alone may reserve 9 in the pending run. In the committed run, P01 through P07 may reserve 9 each and P08 through P10 may reserve 7.20 each. There is no automatic retry with a new quote or a new hash.
- Use the migrated database and leave the payment worker running. Keep browsers, the generic maintenance worker and other rehearsals off this pool. Synchronise the system and database clocks. Live mode refuses a clock difference of two seconds or more. It cannot fast-forward a deadline.

## Run privately

1. Run `node apps/web/server/maintenance/abandon.ts plan` to check signed authority, worker availability and remaining budget. The command is read-only.
2. Only in the dedicated operator shell, use `QUORATE_ENABLE_TESTNET=1 QUORATE_ENABLE_MAINTENANCE=1 QUORATE_ENABLE_ABANDON=1 node apps/web/server/maintenance/abandon.ts --apply`. Allow approximately ten minutes on a clear calendar. Keep the JSON logs private.
3. Use `node apps/web/server/maintenance/abandon.ts audit` for a separate read-only check of the original journal, financial decisions, receipts, calendar, test wallet balances and payment hashes. A completed run reports 37 distinct hashes. The terminal result separates the three unused reservations from the ten settled shares, fourteen unused slices and ten separate maintenance payments.

The first quote remains unpublished for 60 seconds. It expires without any financial action. Each deliberate start creates a new practice slot, a 150-second funding window and at least 180 additional seconds before kickoff. After P01 has three verified holds, all participants leave. The normal payment worker cancels at the real cutoff. All three payer failures, receiver cancellations or expirations and cleared balances must be verified before continuing.

In the committed game the captain closes on ten verified approvals. The participants take no further action. The payment worker completes the existing decisions. The practice venue confirms once funded. The driver waits for the worker to close admissions at kickoff and freezes the evidence before allowing separate maintenance credits. The preserved booking still shows 72 collected.

SIGINT and SIGTERM pause the driver between steps. Keep the payment worker running, inspect the original run and repeat the identical apply command to resume. Missing evidence, a blocked channel, a worker outage or an expired authority requires review. Do not substitute payments, discard history, clear a budget or advance a clock to recover.

## Offline evidence

Run `pnpm exec playwright test tests/maintenance-idle.spec.ts` with Chromium installed. The browser clock advances in 48 one-hour steps on the landing page at 390 × 844. The test rejects write requests and external traffic. The booking link must still be available at the end. Only the browser clock advances.

`node --test tests/maintenance-abandon.integration.ts` uses temporary PostgreSQL storage, simulated wallets and a controlled application clock. It reads the testnet entry and pool status over 48 simulated hours, checks that no quote, invoice, payment or hold appeared, interrupts both bookings and verifies their receipts on restart. It also checks budget continuity and rejects missing or changed evidence. This test does not certify live node deadlines or 48 elapsed hours in a browser.

## Testnet record

On 15 December 2026 the [verified spare](maintenance-spare.md#testnet-record) ran three distinct practice fixtures with the normal payment worker. The node, application and database clocks ran in real time. No personal wallet or commercial pitch took part.

| Event | UTC | Observation |
| --- | --- | --- |
| Unpublished quote | 20:58:32.842 to 20:59:32.842 | The quote expired after 60 seconds without a booking, invoice or hold. |
| Player left before commitment | 20:59:33.108 | One player reserved 9.00 test CKB across three holds. |
| Funding deadline | 21:02:03.049 | The worker cancelled the booking and released the practice slot. Both endpoints confirmed all three releases by 21:02:10.244. Nothing was collected. |
| Players left after commitment | 21:02:10 to 21:02:27 | Ten players committed. The worker settled ten 7.20 shares and released 14 unused holds worth 12.60. Only the practice operator confirmed the funded booking. |
| Second funding deadline | 21:04:40.659 | The booking stayed confirmed for 72.00. No maintenance credit had been issued. |
| Kickoff | 21:07:40.659 | The worker closed admissions. All ten managed players received a separate 7.20 maintenance credit. |

The read-only audit verified 37 distinct hashes across the two bookings and the ten credits. Both endpoints agreed on every result and reported zero fees. The original booking still showed 72.00 collected. The pending and committed hash lists had digest prefixes `bbc23bd11b4a` and `cac01a1f4a66`. Repeating the apply command returned the same result without a new transfer. Health queued the pool at its 72.00 daily limit, and the budget check rejected one additional shannon.
