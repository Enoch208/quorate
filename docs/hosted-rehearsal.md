# Hosted wallet and venue return

## Testnet record

On 15 December 2026 a dedicated test venue paid an offline hosted tenant through an owned Fiber 0.11.0-rc2 trampoline. The native signer ran on a Mac. Both VPS nodes used private, authenticated RPC. One private venue channel and one externally funded tenant channel each started with 50.00 test CKB spendable on each side.

| Check | Recorded outcome |
| --- | --- |
| Pairing | The SDK signed a fresh request for the pinned provider. The local gateway returned the matching tenant. Unauthenticated RPC requests failed. |
| Funding | The client verified the proposed cells, both contributions and a recoverable exit before the owner signed. Both channels reached ChannelReady. |
| Disconnected signer | After the signer exited, the venue dispatched one 1.80 test CKB payment. The payer reported Inflight. The provider reported one in-flight attempt against the expected tenant, channel and invoice hash. |
| Reconnect | The same client reopened encrypted state, checked the recoverable incoming commitment and funding cell, authorised release and verified a complete settled commitment at version 3. |
| Venue evidence | The venue verified the matching preimage and a debit of 1.8018 including the 0.0018 routing fee. Its spendable balance fell from 50.00 to 48.1982. |
| Receiver evidence | The signed receipt matched the original claim, payment and channel. Spendable balance rose from 50.00 to 51.80. A fresh client process returned the same receipt byte for byte. A separate readiness check verified 51.80 against the live channel. Neither channel retained a pending transfer. |

The original external funding helper encoded a CKB dependency incorrectly. The chain rejected that signature. Both parties signed the corrected encoding of the same transaction. The inputs, outputs, hash and 710-shannon mining fee stayed unchanged. The corrected witnesses passed script execution and pool validation before submission. The native client now verifies the owner's witness against the canonical CKB transaction before submission. Never treat an accepted RPC response alone as chain confirmation.

This is the F17 test for a dedicated claim. It does not establish hosted outbound spending, unattended phone signing, a commercial venue booking or recovery after loss of the entire signer store. The [device wallet](fiber-device.md) and [venue calendar](venue.md) have separate acceptance steps.

## Operator setup

Follow the [native client instructions](fiber-hosted-client.md) for the wallet side. Keep credentials, transcripts and private configuration outside the repository. Use owner-only files under a private directory. The operator and client are separate trust roles. The rehearsal used separate files under one local account.

1. Start an authenticated testnet provider with LSP enabled and a separate funded venue. Pin both node public keys. Bind RPC to loopback with browser access disabled. Keep the LSP issuance key only on the provider. Forward each RPC privately. Disable open-ended channel auto-acceptance. Approve just the reviewed peer, temporary channel ID, native asset and contributions.
2. Use a dedicated provider credential granting only `read("node")` and `write("lsp")` for the registration process. Share a separate random 32-byte, lowercase hex enrolment secret with the owner. Bind one root and tenant per listener using the initial SDK public identity. The registration operator file has the following shape.

```json
{
  "chain": "0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606",
  "port": 18473,
  "rpc": 18471,
  "tenant": "<tenant ID>",
  "root": "<compressed owner root>",
  "trampoline": "<compressed provider key>",
  "enrollment": "/private/enrolment",
  "credential": "/private/provider-registration-biscuit"
}
```

3. Run `QUORATE_HOSTED_REGISTRATION=/private/register.json pnpm fiber:register` and the [chain reader](hosted-chain.md) via `pnpm fiber:chain`. The owner registers, reviews and opens the channel. Confirm funding and readiness on both sides. The operator only needs the registration listener while issuing or refreshing tenant credentials.
4. Pin the owner, dedicated invoice public key, receipt public key, channel and claim independently before reading an invoice. Use a separate venue credential granting node, channel, invoice and payment reads plus payment writes. The private payout file has this shape.

```json
{
  "chain": "0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606",
  "venue": { "url": "http://127.0.0.1:18474", "key": "<venue public key>", "token": "<venue payment biscuit>" },
  "database": "<private PostgreSQL URL>",
  "claim": "<unique approved claim>",
  "tenant": "<tenant ID>",
  "root": "<compressed owner root>",
  "payee": "<registered invoice key>",
  "trampoline": "<provider key>",
  "receiptKey": "<owner receipt key>",
  "channel": "<0x-prefixed tenant channel ID>",
  "invoiceFile": "/private/pending.json",
  "receiptFile": "/private/received.json"
}
```

5. Use `umask 077` and `export QUORATE_HOSTED_PAYOUT=/private/payout.json`. The owner issues a signed pending invoice and exits. Save that envelope to `invoiceFile`. Run `pnpm fiber:payout plan` and compare the original claim, invoice hash, amount, fee ceiling, expiry and registered destination. This profile uses one dedicated venue channel and a maximum fee of 180,000 shannons.
6. Once reviewed, supply the exact plan digest as `QUORATE_HOSTED_APPROVAL` and run `QUORATE_ENABLE_TESTNET=1 pnpm fiber:payout send --apply`. During a disconnect keep the claim open. Record provider delivery status using a separate read-only operator credential. Never issue a second payment to resolve a missing reply.
7. The owner reconnects and runs `recover` for the original claim. After a successful exit install the signed received envelope in `receiptFile`. Run `pnpm fiber:payout check`. Only `received` establishes both the payer proof and the matching settlement receipt. A missing payer result, pending delivery, failed attempt or missing owner receipt requires review of the original claim. Keep the journal and recovery state.

Regression coverage includes [registration isolation](../tests/hosted-registration.test.ts), [independent reads](../tests/hosted-chain.test.ts), [venue retries and signature checks](../tests/hosted-payout.integration.ts) and the [native suite](../apps/hosted-client/src/tests.rs).
