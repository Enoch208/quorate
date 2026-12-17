# Give a reviewer their own Fiber testnet wallet

One reviewer controls one P10 browser wallet. The team controls nine prepared wallets and a **practice** pitch. Test CKB moves on Fiber once the users approve payments. No commercial pitch is reserved. The browser trusts the software served by the operator. Keep the owner pilot, real venue desk and weekly wallet separate.

## Prepare an isolated installation

A separate Linux host works. On a shared VPS give each reviewer a private container or VM with a separate network namespace, Tailscale identity, persistent storage, service account and PostgreSQL instance. No host networking or pilot mounts. Use distinct hostnames because browsers send cookies to other ports on the same hostname. Never expose the private desk, wallet RPC, PostgreSQL, browser gateway or Next.js server to the public internet.

1. Use the repository's Node 24 and pnpm versions, install the locked dependencies and build the production site. Run `pnpm --dir apps/web exec next start -H 127.0.0.1 -p 5298` with all payment settings unset. The private invitation and staff services handle their own APIs.
2. Choose a unique number from 01 through 99, one per reviewer. This example uses 01. Create an absolute directory such as `/srv/quorate/review-01` outside the checkout with mode 700. Use mode 600 for files. Set `ROOT` and `umask 077` in each shell. In `$ROOT/network.json` put the dedicated hostname and tailnet IPv4 address, for example `{"hostname":"match-a.example.ts.net","bind":"100.64.0.10"}`. Use the actual host values. Supply a trusted matching certificate and key in `$ROOT/tls.crt` and `$ROOT/tls.key`. Keep the name and address stable.
3. The base port is 24000 + 32 × reviewer number. For 01 grant only this reviewer access to wallet 24054 and invitation 24055 over private HTTPS. Grant only staff access to the desk at 24056. Keep the gateway on 24057 and native nodes on 24032–24053 on loopback. For another number, use base + 22 through + 25 in the same order. Verify these network restrictions before pairing.
4. Prepare the [pinned FNN distribution, private password file and dedicated node directory](fiber-testnet.md#prepare-a-private-installation). Start the supervisor in a persistent service. Use the same command with `--restart` on subsequent boots.

```sh
pnpm fiber:setup --profile full --directory "$ROOT/nodes" --base-port 24032 < "$PASSWORD_FILE"
```

5. Create the dedicated local database `quorate_review_01` with the `btree_gist` extension. Set `PGHOST` to its local socket directory and set `PGPORT` and `PGUSER` for the restricted service account. Use these same settings throughout. Set `QUORATE_CLOSE` and `QUORATE_KICKOFF` to future UTC timestamps ending in Z, closing before kickoff. Create the initial private node profile once.

```sh
QUORATE_POSTGRES=postgres:///quorate_review_01 QUORATE_VENUE='Reviewer practice' \
  QUORATE_CLOSE="$QUORATE_CLOSE" QUORATE_KICKOFF="$QUORATE_KICKOFF" \
  pnpm fiber:profile "$ROOT/nodes"
```

6. With an approved test budget, verify and fund V and P01–P09 only. Leave native P10 running, unfunded and without a channel. A new P10 will pair from the browser. Use a dedicated operator shell with `QUORATE_ENABLE_TESTNET=1`. Scope the initial profile to individual commands. Follow the [channel and probe instructions](fiber-testnet.md#prepare-a-private-installation) with the new peer port.

```sh
export QUORATE_ENABLE_TESTNET=1
QUORATE_FIBER_CONFIG="$ROOT/nodes/profile.json" pnpm fiber:channel open P01 300 150 24033
```

After reviewing the plan, the same channel command with `--submit` commits test funds. Wait for `pnpm fiber:channel status P01` with that same profile to report a ready, connected channel. Run `QUORATE_FIBER_CONFIG="$ROOT/nodes/profile.json" pnpm fiber:probe --approve-7.20-and-1.80` to verify cancellation, collection and return on that channel. After the probe passes, open and verify P02 through P09 individually. Each channel uses 300 from its player and 150 from V, including reserves. Allow for fees and the later browser channel. Never run a booking worker against the initial profile.

## Pair one phone

Keep only the testnet opt-in and dedicated local database settings in the reviewer process. Unset `QUORATE_FIBER_CONFIG`, `QUORATE_POSTGRES`, `QUORATE_STANDING_NODE` and `QUORATE_RENEW_UNUSED_PAIRING`. Use the same account, absolute paths and private files for every command.

```sh
pnpm fiber:reviewer init "$ROOT" --isolated-testnet
pnpm fiber:reviewer wallet "$ROOT"
```

Initialization checks the prior probe, nine two-way channels and empty booking database. It binds a single seat to that database. The wallet service stays running. Use another shell for the remaining steps. Deliver only the single-use link in `seat/pair.json` to the assigned person over a private channel. It expires after 12 hours. Confirm the recipient and device out of band before sponsoring anything.

The reviewer opens the link in ordinary Safari or Chrome with Tailscale connected, chooses **Create device wallet** and keeps that wallet in the foreground. Run `pnpm fiber:reviewer status "$ROOT"` to see the stage. An expired **unused** link can be renewed after stopping the wallet service and automatic restarter. Run `pnpm fiber:reviewer renew "$ROOT" --unused-only`, restart the wallet and privately deliver the new link. A paired browser cannot be replaced this way.

## Sponsor and open the channel

At `awaiting-funding`, review the assignment and approve one grant request.

```sh
pnpm fiber:reviewer reserve "$ROOT" --approve-400-test-ckb
```

This records a single request in the wallet journal and writes `seat/grant-request.json`. **No transfer is sent by this command.** Verify the paired wallet, testnet genesis, address and budget independently. Use the approved external testnet sponsor to send exactly one 400 test CKB cell to the listed `ckt1` address. Record the transaction against the request binding in the sponsor's private ledger. The operator controls the external disbursement and must prevent repeat payments there. Never enter sponsor keys in Quorate.

1. After two more blocks run `pnpm fiber:reviewer funded "$ROOT"`. This checks for a qualifying unspent cell at the registered lock. For a missing request file, a pre-existing cell or an ambiguous transfer, stop and reconcile the original records. Do not send again.
2. The reviewer selects **Open channel** once. This commits 300 test CKB from the phone including a 100 reserve, plus a separate opening fee.
3. At `channel-requested`, verify the offer and use `pnpm fiber:reviewer accept "$ROOT" --approve-150-test-ckb` to contribute 150 test CKB from V. Wait for `ready`. If acceptance is unresolved, preserve both channel records and check the original transaction. Never delete a marker to retry.
4. Run `pnpm fiber:reviewer activate "$ROOT"` once the browser and venue agree. Deliver **only** the player code in `seat/player.json` privately, separately from the link. Staff retain `seat/staff.json`. The remaining files contain private access data and must stay on the server.

## Run the booking

Run `pnpm fiber:reviewer serve "$ROOT"` as a persistent service alongside the wallet, Next.js and node supervisor. It starts a worker for the browser profile, invitation server and private desk. When the worker and browser channel are ready, use another shell to run `pnpm fiber:reviewer invite "$ROOT" --open-practice`. This publishes and reserves the practice slot and delivers the link to the paired browser. Repeating the command during the open game returns the same invitation. Publication alone places no holds.

1. Staff sign in to the private practice desk as P01, open the game and select **Review nine practice players**. Verify the limits and authorise up to 77.40 test CKB only with control of those wallets.
2. The reviewer opens the invitation from their wallet, uses their separate player code and enters a 7.20 test CKB limit. Review and approve or decline in the wallet. A decline leaves the payment uncollected. Keep the wallet available for the result.
3. For an approved booking follow the [practice and cancellation walkthrough](fiber-device.md). Check the 72.00 collection, release of unused holds and the return to the original wallet after cancellation. Distinguish a return due from a verified receipt. Keep the wallet open and run the device audit against the browser profile after settlement.

```sh
QUORATE_FIBER_CONFIG="$ROOT/seat/profile.json" pnpm fiber:device-audit --device-file "$ROOT/seat/device.json"
```

For later games, publish and grant the next available practice slot in the staff desk and use **Copy phone link**. Preserve browser data, databases, original wallet and all channel records through restarts. Restart the existing services with the same settings. Keep access available until obligations have settled, then revoke reviewer network access. Never reuse an installation for another reviewer.

## Offline checks

Run `node --test scripts/reviewer/*.test.mjs scripts/reviewer/flow.integration.mjs` with OpenSSL, PostgreSQL tools and Node 24. Tests use disposable TLS, SQLite and PostgreSQL and exercise the actual pairing, invitation and desk handlers. RPC responses and worker readiness are simulated. These checks provide no live funding, physical signing or venue evidence.
