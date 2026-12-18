# Private Fiber testnet pilot

For ten people signing from their own phones without Tailscale, use the [independent phone trial](independent-phones.md).

The pilot uses one private Linux host. A phone opens the owner desk over Tailscale HTTPS. The Mac is needed for the initial network approval and to hand over the private address and owner code. The phone creates and stores its signing identity locally.

For a ten-person game with nine managed test wallets and one paired phone, use the [field trial guide](field-trial.md). The separate player entry point accepts game-specific codes. Staff and the P10 wallet stay private.

## Phone entry points

| Port | Purpose | Becomes available |
| --- | --- | --- |
| 8742 | Owner sign-in, current pairing link, access codes and reviewed actions | After network and certificate checks |
| 8744 | Browser wallet and authenticated Fiber peer tunnel | After network and certificate checks |
| 8746 | Weekly practice registration and managed P02 wallet | After network and certificate checks |
| 8743 | P10 invitations for both booking profiles | After a verified device channel |
| 8751 | Practice desk with role switching | After a verified device channel |
| 8750 | Venue desk with individual operator and player identities | After a verified device channel |

All use the same pinned DNS name. Do not publish the Docker ports. The browser wallet needs the original HTTPS origin and its browser storage for future approvals. The operator is trusted to serve the software and manage the test accounts. Use a separate private host and test balances only.

## Public practice game

Visitors open [the live game](https://live.usequorate.xyz) in a browser and choose **Play a real testnet game**. No sign-in, private network, wallet or phone is needed. The team controls the venue and ten prepared wallets. These are real Fiber testnet payments on a practice calendar. Test CKB has no cash value. The public page never reserves an external pitch.

The controller starts a separate worker and HTTPS desk when `/pilot/judge/https.json` exists at startup. It does not wait for phone pairing. Keep this directory private with mode 0700 and files at 0600. Leave both private desk profiles unchanged. Paths here are inside the pilot container.

1. Prepare `/pilot/judge/profile.json` using the testnet `chain`, `database` and `nodes` from the full prepared profile in `/pilot/nodes/profile.json`. Use V and P01 through P10 exactly. Each node has its pinned compressed public `key`, private RPC `url` and optional authentication `token`. Use the original prepared P10 node. The device profile puts that node at P11 and has a browser gateway at P10. Do not copy those assignments.
2. Give the profile its own random 32-byte lowercase hex `key`. Set `codes` to a map of V and P01 through P10 to distinct SHA-256 hex digests of fresh random secrets. The worker uses these bindings internally. Omit `practiceDigest` on a new installation. An existing value still loads, but neither it nor the individual secrets enable public sign-in. Keep the key and database stable across restarts.
3. Include the following practice fields. Both files must use the exact public HTTPS origin without a trailing slash. Choose a UTC daily limit from 1 to 50. The dates form a rolling template. Use a distinct resource, an IANA time zone and a kick-off at least two minutes after the joining deadline. Omit `device`, `phoneOrigin`, `walletOrigin`, `operatorDesk`, `standing`, `exactEight` and any price reduction.

```json
{
  "judge": { "origin": "https://live.usequorate.xyz", "dailyGames": 5 },
  "slot": {
    "venue": "Quorate practice pitch",
    "deadline": "2026-12-18T17:00:00Z",
    "startsAt": "2026-12-18T18:00:00Z"
  },
  "inventory": {
    "mode": "operator",
    "practice": true,
    "resource": "Live practice pitch",
    "timeZone": "UTC",
    "endsAt": "2026-12-18T19:00:00Z"
  }
}
```

Use the [existing two-way probe and channel checks](fiber-testnet.md#activate-only-for-an-authorised-run) for this wallet group. Each publication checks for 9.00 spendable test CKB per player. The daily cap counts published games, including cancelled and unfilled ones. It resets at midnight UTC. Other profiles using these channels also consume capacity. There is no automatic refill here.

Caddy terminates public TLS for `live.usequorate.xyz`. Install a separate internal TLS certificate and key on the loopback listener. Pin that internal certificate in Caddy and use its internal DNS name for upstream TLS verification. Keep the public certificate and its private key on Caddy. Add `/pilot/judge/https.json` last, using the same public origin as the profile.

```json
{
  "bind": "127.0.0.1",
  "listenPort": 8752,
  "webPort": 5298,
  "origin": "https://live.usequorate.xyz",
  "profile": "/pilot/judge/profile.json",
  "certificate": "/pilot/judge/internal.pem",
  "key": "/pilot/judge/internal-key.pem"
}
```

Configure Caddy to proxy over HTTPS through the loopback forwarder in the pilot namespace. The forwarder relays TLS to `127.0.0.1:8752` so the peer at the listener is exactly `127.0.0.1`. Preserve the original public Host, Origin when present, and Sec-Fetch-Site. Strip `Forwarded`, every `X-Forwarded-*` header and `Via` from the final upstream request, including headers added by the proxy. Send no PROXY protocol. Keep certificate verification enabled and the web server, database, private desks and RPC endpoints private.

The listener redirects the root to `/live`. The page reads aggregate progress from `/api/testnet`. The only writes are starting a session and choosing its limit. A secure, HTTP-only cookie identifies the visitor’s receipt for up to 12 hours or until they play again. All visitors together share limits of 500 requests, 60 posts and 12 start or login attempts per minute. A competing visitor can watch the game and see when to try again. They cannot take over a place or view another visitor’s hashes.

The captain publishes, the venue reserves the practice pitch and the worker approves nine teammates through the existing practice lineup. The visitor joins as P10. Once all ten holds are verified the captain closes joining. After collection and release are verified, the venue confirms, cancels the practice booking and the prepared wallets claim their refunds. The worker continues if the visitor closes the browser. The joining window lasts two to three minutes. Without a tenth player, the deadline releases 77.40 without a charge.

Check the receipt and expand **Proof**. At a 7.20 limit expect 72.00 collected, 12.60 released without charge and ten refunds of 7.20. At a 9.00 limit expect 14.40 released with the same collection and refunds. The next game waits until all holds have cleared and each player's payments and refunds balance. If verification stalls, keep the worker and journal intact and reconcile both ends of the original hashes before any recovery.

## Deploying this installation

The scripts in [scripts/pilot](../scripts/pilot) supervise an already provisioned installation. They do not create balances or recover channels from seed keys. The base is `~/.local/share/quorate-pilot`, owned by the service account with directory mode 700 and sensitive files mode 600.

- `app` contains a Linux production build of the checkout, locked dependencies and the verified Linux Fiber binary. The `quorate-web` process serves the frontend on loopback port 5298. The Next.js application does not process private payments.
- `quorate-db` serves PostgreSQL 16 over the mounted `socket` directory. Both wallet groups share this database and its existing probe records. Keep the local simulation database separate.
- `quorate-tail` owns the private network namespace. The web, controller and native node groups share that namespace. Only the private HTTPS listeners bind to the Tailscale address. All node RPC and gateway ports stay on loopback.
- `quorate-device-nodes` and `quorate-weekly-nodes` run the original complete wallet directories, with base ports 18000 and 19500. Start each node sequentially. Never start a second copy of an active channel or restore stale state over a newer channel.
- `pilot/nodes/profile.json` and `pilot/weekly-mobile/channels.json` reference the respective groups. `pilot/weekly-mobile/weekly-code.txt` must match P02. `pilot/template.json` supplies a rolling practice slot with `inventory.practice` set to true. `pilot/device/user` starts empty for an unpaired device. `pilot/owner-code.txt` contains an independent 16-byte random value encoded as lowercase hex.
- The restricted testnet sponsor and its locked dependencies live outside Git under `pilot/operations`. It must verify testnet genesis, match the venue key, check the live paired funding lock and return a preview without broadcasting. Only the reviewed hash may be submitted. The controller rejects a different recipient, any amount other than 400 test CKB and fees outside 1–99,999 shannons. Never remove a journal entry to force a retry.
- Put the expected private DNS suffix in `pilot/tailnet.txt`. Install the two `quorate-phone` units under `~/.config/systemd/user`, enable user lingering, reload the user manager and enable the timer. Its refresh script waits for a matching approved host and HTTPS domain, validates the certificate and key, and starts `quorate-pilot`. It checks every 30 seconds and replaces the certificate during the final week. The original device name, domain, IP and ports must stay stable.

## Run a phone practice game

On the private VPS, run `docker exec quorate-pilot node scripts/pilot/practice.mjs status`. Check the kick-off time and copy the practice reference. It identifies just this invitation. The phone uses its separate **Player P10** code under **Phone wallet → Practice access codes** in the owner desk.

Run each command only when you want that step. Replace `REFERENCE` with the value from the status check.

| Command | What happens |
| --- | --- |
| `docker exec quorate-pilot node scripts/pilot/practice.mjs team REFERENCE` | Authorise up to 77.40 test CKB in holds for nine prepared wallets. Wait for all nine before joining on the phone. |
| `docker exec quorate-pilot node scripts/pilot/practice.mjs book REFERENCE` | Wait for P10 to approve 7.20 test CKB on the phone. Close joining only when all ten holds are verified. Confirm the practice booking after collection and release, then stop. |
| `docker exec quorate-pilot node scripts/pilot/practice.mjs refund REFERENCE` | Cancel the confirmed practice booking for everyone and request the nine prepared players’ refunds. P10 claims separately on the phone. |

The commands use the private practice desk and the existing payment worker. Each stops after 15 minutes. Check the receipt before resuming the same step on the same invitation. Stopping the command leaves active holds and the joining deadline in place. These actions never reserve a real pitch or sign for P10.

## Operator checks

Run as the service account on the host. Do not print the complete Tailscale status, registration files, cookies, funding logs or access codes.

```sh
systemctl --user is-active quorate-phone.timer
systemctl --user show quorate-phone.service --property=Result
docker ps --filter name=quorate --format '{{.Names}} {{.Status}} {{.Ports}}'
docker exec quorate-pilot node apps/web/server/device/provision.ts status /pilot/device/user/device.json
```

While network approval is pending the timer succeeds without creating the controller. Once online, the last command reports a redacted stage and exits with code 2 until the channel is ready. A browser wallet never approves a debit on the server. See [device setup and refunds](fiber-device.md) and [venue operations](fiber-testnet.md).

For the [managed weekly wallet](standing.md), create the approval key on the phone and link only the public key from the owner desk. Registration starts a single timed practice fixture with an 85-minute joining window. It does not authorise spending. Sign the weekly instruction separately. The worker checks the original schedule and payment proofs. Only an authorised P02 hold at the ten-player share enables the reviewed team booking. Cancellation submits nine claims. P02 claims separately. Automatic practice holds and confirmation never grant a real calendar slot.

## Recovery

Stop writes before moving a complete installation. Preserve both channel stores, manifests, passwords, pinned profiles, device SQLite files and WAL, sponsor and channel markers, the database, private network identity and TLS materials together. Verify hashes before restarting. Compare each channel ID, outpoint, balance on both ends, unsettled amounts and probe records. Keep old launchers disabled. After any new activity the previous snapshot is historical evidence only.

Restart the same controller against the existing data. For an interrupted team booking, refresh the original fixture, review the recovery message and use the same roster. For an unresolved grant or channel response inspect the original journal and both peers before any further action. Never create a replacement wallet to resolve a missing response.
