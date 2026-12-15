# Hosted testnet rebate wallet

This opt-in native client handles one F17 rebate for a dedicated hosted tenant. It uses the [Fiber 0.11.0-rc2 SDK](https://github.com/nervosnetwork/fiber/tree/v0.11.0-rc2/crates/fiber-lsp-sdk), package `fiber-lsp-sdk` 0.1.0 with JSON support. The signer runs under the wallet owner’s account. The web server cannot use this client to spend from a tenant. Public T signs invoices using its tenant protocol key. The client retains the root identity, channel keys, payment secret and a separate receipt key.

See the [live receipt and venue payout procedure](hosted-rehearsal.md) for the independent operator steps.

## Scope and prerequisites

- Use test CKB only. The client accepts one 1.80 test CKB return, one dedicated private channel, one approved funding transaction and one claim. It rejects outgoing payment requests, other assets, MPP, cooperative close and provider-initiated on-chain signing requests. Keep independent channel monitoring and a reviewed recovery and exit procedure in place before funding. This client alone does not cover watchtower or dispute handling.
- Provision a compatible funded FNN with LSP, channel signing, tenant authentication, public trampoline routing and a funded route from the venue. Public T must contribute at least 1.80 CKB above its shutdown reserve. Keep FNN and the registration gateway private. Use separate authenticated local tunnels for remote services. Pin Public T’s compressed key independently. Never forward operator credentials to this client.
- Provide a trusted, independently sourced [CKB testnet reader](hosted-chain.md) on a different loopback port. Verify the source and network before use. The wallet checks genesis, tip time, live input and funding cells and median time. A reader under the provider’s control cannot independently verify that provider.
- Use a private Unix workstation, Rust 1.95.0 and an authenticated, reviewed checkout of the release above. The wrapper takes `QUORATE_FIBER_SOURCE` as the absolute checkout directory and runs Cargo offline with the committed lockfile. Provision the dependency cache in advance. Keep the trusted checkout, build cache, private state and credentials outside the web app. The client has no HTTP listener.
- Set a restrictive umask, create an empty owner-only directory with mode 0700 and store an independent, random **32-byte raw** encryption key in a separate 0600 file. Create the registration bearer as a separate 0600 file with the 64 hex characters expected by the registration gateway. Never paste secrets into commands, messages, repository files or URLs. Use absolute paths for all wallet files.

The owner’s 0600 JSON configuration has this shape. Replace the placeholders locally.

```json
{
  "directory": "/private/wallet/state",
  "key": "/private/keys/wallet.bin",
  "registrationBearer": "/private/keys/enrolment",
  "gateway": 18473,
  "rpc": 18471,
  "chain": 18476,
  "trampoline": "<compressed Public T key as lowercase hex without 0x>"
}
```

## Register and prepare

Set `CONFIG` to the absolute path of the owner configuration. Run these commands from the repository root.

```sh
umask 077
apps/hosted-client/run.sh "$CONFIG" init
apps/hosted-client/run.sh "$CONFIG" info
```

Bind the public `root`, `tenant` and `trampoline` from this initial output to the private registration gateway. Verify the owner’s separate `receiptKey` through a trusted channel. The SDK reserves its root key for tenant registration. Pin the public receipt key independently because an arbitrary self-supplied signing key would prove nothing.

```sh
apps/hosted-client/run.sh "$CONFIG" register
apps/hosted-client/run.sh "$CONFIG" prepare
```

Registration sends only the SDK registration proof with a fresh request ID and timestamp to `POST /register`. The encrypted wallet keeps the returned tenant token, expiry and invoice key. A lost reply can be retried with `register`. The client rejects credential refreshes that change the tenant, root or payee. The command `prepare` reserves a durable SDK signer and returns a temporary channel ID. Provide that ID and the verified tenant payee to the operator before a manual channel acceptance.

## Open a dedicated channel

Create an owner-only opening JSON file with these fields.

| Field | Source |
|---|---|
| `request` | Exact Fiber `OpenChannelWithExternalFundingParams` with pinned Public T pubkey, `public: false`, native CKB funding, matching owner funding and shutdown scripts, explicit commitment delay, commitment and funding fee rates. Omit external signer material. The wallet supplies it. |
| `network` | SDK `OpeningNetwork` with trusted packed no-argument funding and commitment lock scripts, commitment dependency count, epoch duration and minimum shutdown fee from the independent testnet deployment. |
| `maxDebit` | Owner-selected integer shannon ceiling on net debit, including fees. |
| `maxFee` | Owner-selected integer shannon ceiling on the whole transaction fee. |

Keep copies of the proposal and signature private. Review all inputs, output locks and amounts, shutdown scripts, cell dependencies, counterparty and fees before approving. Never feed a digest straight back without checking the transaction. Use the original file and same digest after an interruption.

```sh
apps/hosted-client/run.sh "$CONFIG" propose "$OPENING" > "$PROPOSAL"
apps/hosted-client/run.sh "$CONFIG" open "$REVIEWED_DIGEST" > "$APPROVED"
```

Wait for `readyForFunding` to be true. The SDK must hold a complete local exit commitment and a matching peer opening before the owner signs anything. Use an independent testnet funding wallet to sign only the owner inputs of `unsigned_funding_tx` from that approved response. Store the signed CKB transaction JSON directly in a 0600 file. Only standard testnet secp256k1 sighash locks are supported. Leave the peer’s original witnesses untouched.

The optional local `sign` command can sign the approved opening using a separate 0600 file containing the **raw 32-byte** testnet funding key. Keep this key independent of the encryption key and the signer. This command checks the reviewed digest, standard testnet dependency group, recovery exit and live owner inputs before reading the key. It never submits the transaction or contacts the tenant.

```sh
apps/hosted-client/run.sh "$CONFIG" sign "$REVIEWED_DIGEST" "$FUNDING_KEY_FILE" > "$SIGNED_TRANSACTION"
```

Check the owner witness separately before submission. The `submit` command repeats these checks and the live input verification. RPC acceptance alone does not establish chain confirmation.

```sh
apps/hosted-client/run.sh "$CONFIG" verify "$SIGNED_TRANSACTION"
apps/hosted-client/run.sh "$CONFIG" submit "$SIGNED_TRANSACTION"
apps/hosted-client/run.sh "$CONFIG" ready
```

Check the transaction hash independently. Wait for a live funding cell and a ready channel. If submission times out, check the exact original funding hash before considering any further action. Do not allocate a replacement signer or construct another funding transaction. The client retains the exact signed transaction and will not accept changed signatures. Pin the final channel and tenant invoice key with the venue in addition to the original identity keys.

## Receive and reconnect

The venue must associate the original claim ID with the correct player before accepting a pending envelope. Use a fresh claim consisting of 1–64 letters, digits, hyphens or underscores. The fixed amount is 180000000 shannons.

```sh
apps/hosted-client/run.sh "$CONFIG" invoice "$CLAIM" 180000000 > "$PENDING"
```

This command exits, leaving the channel signer offline. The pending envelope contains an exact, signed Fibt hold invoice with one hour of validity and a 24-hour final TLC delta. Its destination is the registered tenant’s invoice key with the pinned public trampoline hint. Only the SHA-256 payment hash goes into invoice creation. Give the pending envelope to the authorized venue operator. The operator must verify its identity and amount, approve the specific payout, and observe the in-flight payment before reconnecting the signer. The provider’s buffering window can end earlier than invoice expiry.

```sh
apps/hosted-client/run.sh "$CONFIG" recover "$CLAIM" > "$RECEIPT"
```

Use the same command after a disconnect. A timeout, cancellation, unavailable reader or insufficient commitment leaves the claim unresolved. Keep the original payment attempt and reconcile it before any manual recovery. A client that observes `Received` still requires a recoverable incoming commitment, protected peer history, a live funding output and adequate TLC time before releasing the preimage. The SDK authorizes release locally before the tenant RPC receives it. A final receipt requires `Paid`, aligned settled commitments, completed local signature, prior peer revocations and exactly 1.80 added to the spendable balance after reserves. The signed receipt contains a digest of local recovery data. The digest alone cannot reconstruct a channel or independently prove settlement. The venue must check its own successful payment and match the original claim, hash and owner signature before booking the return.

## Recovery and checks

The wallet uses one process lock, atomic SDK compare-and-swap writes and AES-256-GCM with fresh nonces and record-specific authenticated data. Keep exact, current encrypted backups under exclusive ownership and protect the wrapping key separately. A root secret alone cannot restore commitments or nonce state. Never run a second writable copy or restore an old snapshot to resume signing. The local store cannot detect a wholesale filesystem rollback by itself.

```sh
apps/hosted-client/run.sh --test
cargo +1.95.0 test --offline --locked --manifest-path "$QUORATE_FIBER_SOURCE/Cargo.toml" -p fiber-lsp-sdk
```

Offline tests check identity binding, restart, encrypted storage, signature scope, invoice terms and refusal paths. A real F17 acceptance also requires evidence of an actual venue payment during a signer disconnect, independently verified recovery, and a matching venue receipt after reconnect.
