# P10 wallet approval

Use this flow for a private CKB testnet run on a computer or a paired phone. Quorate prepares a hold invoice. A separate browser origin displays the terms and signs the player's decision. A team-operated Fiber node signs the channel update. The web app can query the channel, request a refund to that node and check decisions through a limited gateway. That gateway rejects outgoing payments.

The browser stores a non-extractable P-256 approval key in IndexedDB. The browser key authorises requests to the local signer. The FNN identity and channel keys remain on disk with the node operator. Whoever controls the machine, the signer's files or the raw payment credential can still move funds. A team-funded node with a browser approval step is an interactive test wallet. It provides no evidence of independent custody on a phone.

## Start privately

Use Node.js 24 and a dedicated FNN v0.11.0-rc2 payer with a funded, private, two-way native test CKB channel to the intended venue node. Enable [FNN RPC authentication](https://github.com/nervosnetwork/fiber/blob/v0.11.0-rc2/crates/fiber-lib/src/rpc/biscuit.rs) and bind the payer RPC to loopback. The signer requires an authenticated node identity check and an explicit denial of an anonymous check. Supply separate capabilities for the signer and the booking service. Keep the raw payer credential, pairing code and approval database outside the booking service's trust boundary.

Put the signer settings in a private JSON file outside the repository. Use an absolute path, an owner-only directory with mode 700 and a file with mode 600.

| Setting | Required value |
| --- | --- |
| `actor` | `P10` |
| `player` | Object containing the payer's loopback RPC `url`, compressed public `key` and scoped FNN `token`. The signer reads the node, channels, invoices and payments and writes invoices and payments. |
| `venue` | Object containing the venue RPC `url`, pinned compressed public `key` and a read-only `token` where configured. Allow reading the node, channels and invoices. |
| `port` | Loopback browser port, for example 18540 |
| `publicOrigin` | Optional dedicated HTTPS wallet origin for phone access, for example `https://wallet.example.test:9443`. Omit for loopback-only approval. |
| `gatewayPort` | Different loopback port, for example 18541 |
| `gatewayToken` | Independent random 32 bytes in lowercase hexadecimal, shared only with the booking service |
| `pairingCode` | Independent random 16 bytes in lowercase hexadecimal, given only to the intended browser user |

From the repository root, set `SIGNER_FILE` to that path and run the signer in its own terminal.

```sh
node apps/web/server/signer/index.ts "$SIGNER_FILE"
```

In the separate booking profile set `walletOrigin` to the signer's origin, for example `http://127.0.0.1:18540`. Set `nodes.P10.url` to the gateway origin, for example `http://127.0.0.1:18541`, `nodes.P10.key` to the payer's public key, and `nodes.P10.token` to `gatewayToken`. Use a dedicated profile and database for the run. Preserve all old profiles and outstanding obligations. Follow the [private testnet guide](../../../../docs/fiber-testnet.md) for the worker and web server.

## Use a phone

Choose two separate HTTPS origins with certificates trusted by the phone. Set the booking profile’s `phoneOrigin` to the invitation origin and its `walletOrigin` to the signer’s exact `publicOrigin`. Use the canonical form without a trailing slash, path, query or fragment. Include any nonstandard port. Keep the wallet origin dedicated to the signer. Never host booking content or third-party scripts on it.

Forward only the wallet document and assets (`GET /`, `/base.css`, `/wallet.css`, `/client.js`, `/inter.woff2`, `/dm-sans.woff2`) and the three actions (`POST /pair`, `/review`, `/decide`) to the loopback browser port. Rewrite Host to the internal address. Preserve the browser’s Origin, Sec-Fetch headers, Content-Type and X-Quorate-Wallet headers, plus the signer’s response headers. Disable request-body logging. Keep the gateway, raw RPC and configuration private.

Choose the origin before pairing. The signer binds its journal to the wallet origin and refuses to start if it changes. Preserve the original setup for pending payments. Reconcile all obligations before provisioning a separate profile with fresh pairing credentials. The phone stores the approval key. The team's node retains the channel keys.

## Approve, refuse and recover

1. Open the invitation in a persistent browser profile on the intended device. Connect as P10. Review the private limit, then open the wallet from the invitation. Check the wallet origin before entering the one-time pairing code. The player access code and pairing code serve different purposes.
2. Review the fixture, maximum, amount already held and this invoice. Approve or refuse. A 7.20 test CKB limit uses one approval. A 9.00 limit needs separate approvals for 7.20, 0.80 and 1.00. An arrival after booking pays the agreed share in one request.
3. Return to the invitation for the result. Wait for both wallets to confirm the payment state. A refusal is final for that hash. The booking worker reconciles the remaining holds.
4. Keep the node, gateway and worker running during reconciliation and refunds. If a reply is lost, reopen the original request in the paired browser. The signer stores the decision before attempting a send and checks the same payment hash on reload. It never retries an uncertain debit automatically.
5. Preserve the browser profile and the `.sqlite` file beside the signer configuration. After a restart use the same files, ports and identities. If you lose the paired browser, reconcile outstanding payments with the wallet operator before arranging recovery. Deleting storage or creating another signing database can lose evidence.

## Verify offline

Run `node --test tests/signer.test.ts` and `node --test tests/signer-browser.integration.ts`. The second command needs OpenSSL and local Playwright Chromium and WebKit. It exercises phone and desktop viewports, pairing, refusal, a new approval, restarts and cross-origin rejection. These tests use disposable identities, temporary TLS certificates and simulated FNN responses. They do not move test CKB or contact an external venue. Test the actual certificate and browser on the target phone before a live run.
