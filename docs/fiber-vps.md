# Private Fiber testnet pilot

The pilot uses one private Linux host. A phone opens the owner desk over Tailscale HTTPS. The Mac is needed for the initial network approval and to hand over the private address and owner code. The phone creates and stores its signing identity locally.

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

## Deploying this installation

The scripts in [scripts/pilot](../scripts/pilot) supervise an already provisioned installation. They do not create balances or recover channels from seed keys. The base is `~/.local/share/quorate-pilot`, owned by the service account with directory mode 700 and sensitive files mode 600.

- `app` contains a Linux production build of the checkout, locked dependencies and the verified Linux Fiber binary. The `quorate-web` process serves the frontend on loopback port 5298. The Next.js application does not process private payments.
- `quorate-db` serves PostgreSQL 16 over the mounted `socket` directory. Both wallet groups share this database and its existing probe records. Keep the local simulation database separate.
- `quorate-tail` owns the private network namespace. The web, controller and native node groups share that namespace. Only the private HTTPS listeners bind to the Tailscale address. All node RPC and gateway ports stay on loopback.
- `quorate-device-nodes` and `quorate-weekly-nodes` run the original complete wallet directories, with base ports 18000 and 19500. Start each node sequentially. Never start a second copy of an active channel or restore stale state over a newer channel.
- `pilot/nodes/profile.json` and `pilot/weekly-mobile/channels.json` reference the respective groups. `pilot/weekly-mobile/weekly-code.txt` must match P02. `pilot/template.json` supplies a rolling practice slot with `inventory.practice` set to true. `pilot/device/user` starts empty for an unpaired device. `pilot/owner-code.txt` contains an independent 16-byte random value encoded as lowercase hex.
- The restricted testnet sponsor and its locked dependencies live outside Git under `pilot/operations`. It must verify testnet genesis, match the venue key, check the live paired funding lock and return a preview without broadcasting. Only the reviewed hash may be submitted. The controller rejects a different recipient, any amount other than 400 test CKB and fees outside 1–99,999 shannons. Never remove a journal entry to force a retry.
- Put the expected private DNS suffix in `pilot/tailnet.txt`. Install the two `quorate-phone` units under `~/.config/systemd/user`, enable user lingering, reload the user manager and enable the timer. Its refresh script waits for a matching approved host and HTTPS domain, validates the certificate and key, and starts `quorate-pilot`. It checks every 30 seconds and replaces the certificate during the final week. The original device name, domain, IP and ports must stay stable.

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
