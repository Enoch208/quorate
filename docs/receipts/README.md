# Quorate / Inspect three recorded bookings

Extract [the review archive](https://usequorate.xyz/evidence-data/Quorate-check.zip). Run these checks inside the extracted folder. They work offline and use only standard libraries.

1. Run `node verify.mjs` with Node.js 24 to verify the three Quorate signatures, compare file digests and match the CSV rows to the signed JSON recordings.
2. Run `python3 -I check.py` with Python 3.10 or later to check the accounting. You can also open the CSV files directly.

The public key is pinned in the app and verify.mjs. Compare it with the reviewed source before relying on an archive supplied by someone else. On 17 December the operator re-read all 81 original transfers from both testnet endpoints, checked the ledger and compared the results to the archived transfers using a private lookup. Each P-256 signature covers a Quorate report, including the recording checksum and a commitment to the terminal observations. A signature identifies the report key. It cannot replace a fresh check at both endpoints.

## Scope

These are redacted observations from 15 December 2026, 16:53-16:55 UTC. Quorate recorded three controlled CKB testnet exercises on FNN 0.11.0-rc2. Our team ran the venue, ten prepared player nodes and automated browser sessions. Zero external testers. Internal inventory. No pitch was booked. Test CKB has no cash value. We excluded the separate three-transfer channel probe. The source manifest lists Git base 42fd2b4 with local changes. This snapshot does not identify a clean release build.

| Game | Collected | Released unused | Paid back | Venue net |
| --- | ---: | ---: | ---: | ---: |
| A0. Nine interested | 0.00 | 77.40 | 0.00 | 0.00 |
| A. Ten joined | 72.00 | 12.60 | 0.00 | 72.00 |
| B. Eight paid, two joined later | 86.40 | 0.00 | 14.40 | 72.00 |

All amounts are test CKB. Direct transfer fees here were zero. Figures exclude opening and funding costs. Each player could reserve 7.20, plus 0.80 and 1.00 for a 9.00 limit. Several payment records can belong to one player.

## Check one channel by hand

In observations.csv, filter B to rows where P01 appears at either end. Count only the final status per transfer. Three paid amounts total 9.00. A later payment of 1.80 goes from V to P01. In balances.csv subtract the ending player balance from its opening balance. The difference is 7.20. The venue side changes by the same amount in the other direction. Repeat for A. The 0.80 and 1.00 holds are released there, so no reverse payment was needed.

The run order was B, A, A0. B includes an intermediate balance snapshot after three payouts. The venue had received 86.40 and paid back 5.40. The other five payments totalled 9.00. The checkpoint alone cannot establish why the process paused.

## What the check establishes

T001-T081 are local aliases, not network hashes. The paired rows record the payer and recipient states observed by our adapter. Held rows show an in-flight payment and a received invoice. The payer's Failed and recipient's Cancelled states together represent a released hold in these runs. A Paid invoice must match a successful sender. The program checks distinct references, matching terms, amount tiers, terminal observations, recipients, transfer fees, intermediate balances, final balances and continuity across runs. It also compares the exported files to the SHA-256 checksums in the script. All arithmetic uses integer hundredths for this two-decimal dataset.

These are team-supplied records. Checksums detect changes relative to this copy. Neither they nor the spreadsheet independently authenticate a Fiber payment. For network evidence, ask the operator to re-read a completed run from both wallets and compare the result to the matching booking ledger. Separate phone or venue evidence must carry its own run identifier. Keep wallet secrets and personal data private.

[Interactive simulation](https://usequorate.xyz/demo) · [Separate refund simulation](https://usequorate.xyz/demo/returns) · [Recorded results](https://usequorate.xyz/evidence)
