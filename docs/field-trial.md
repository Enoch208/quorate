# Ten-player field trial

For ten people signing from their own phones without Tailscale, use the [independent phone trial](independent-phones.md).

Use this route for a real group with a manually managed pitch. Each of nine players reviews a limit from their phone. Quorate signs with nine separate managed wallets. P10 approves and signs from the original paired browser. All payments are Fiber testnet payments. Keep the venue's normal payment method separate. Test CKB has no cash value.

## Run the game

1. Get consent, agree on the actual pitch and confirm that the operator can reserve it. Keep names, addresses, codes, calendar references and passes out of recordings. Reconnect P10 on the usual private network and resolve any earlier refunds. Keep the browser wallet visible while checking it.
2. Use the private trial desk on port 8756. Use the owner desk's **Venue** tab to find the venue and P01 staff credentials. Keep the reusable credentials private. The captain needs the venue profile's P01 credential to manage the game. The separate game code for seat P01 gives the player no captain controls.
3. As the venue, choose **Offer slot**. Allow time for onboarding. Set the joining deadline within the next two hours and at least two minutes before kick-off. Check the date and time zone. As the captain, publish only the agreed offer.
4. As the venue, block the actual calendar first. Enter the reference on the invitation and grant the slot. Run the check below while the paired wallet is online. Before sharing, verify the hold, correct assignment of ten distinct people and access to the private P10 wallet.
5. Under **Invite players P01–P09**, copy the team link. It opens in an ordinary browser. Choose each seat and privately deliver its game code to that player, separately from the link. Reveal one at a time. Codes work for that game, including reopening the receipt. Hiding a code or ending a 12-hour session does not revoke the code. Stop handing out codes if one is misdirected. Check the original receipt and resolve any pending payments before replacing a game.
6. Send the separate **Phone invitation** to P10. Use **Phone wallet → Practice access codes → Player P10** in the owner desk for the existing paired code. P10 needs private network access. Use the same browser profile as the wallet and keep its data intact.
7. Each player sets their limit and reviews the hold. When the group changes during review, check the new details and decide again. No action automatically resubmits a rejected version. Count only verified holds. P10 must approve each requested hold in the wallet.
8. Close joining as captain after checking the roster and price. With ten verified shares at 7.20 test CKB, the fee totals 72.00. Unused holds are released. The operator must [confirm the real calendar outcome](venue.md) after collection. A payment alone does not confirm the pitch. Players open their own passes after booking.
9. If cancelled or declined, check the outstanding amount on each original invitation. Request any return due. P10 should switch back to the wallet after requesting. Check both wallets and the venue report before counting a return as received. Use a separate practice fixture to demonstrate cancellation without disturbing a real reservation.

## Check readiness

On the installed VPS, run the following from the pilot account. It reads the active deployment's profiles and database. The check starts no workers. No approval or booking commands run.

```sh
bash "$HOME/.local/share/quorate-pilot/field/base/scripts/pilot/trial-vps.sh" check
```

On a provisioned installation with direct access to the same database, set `QUORATE_FIBER_CONFIG` to the venue profile, `QUORATE_PRACTICE_CONFIG` to its sibling practice profile and `QUORATE_JUDGE_CONFIG` to the judge profile when it shares the channels. Run `pnpm fiber:trial`. The command uses a repeatable read, read-only transaction and asks the nodes for identity, peer and channel information. It prints no access codes or payment identifiers.

A positive result applies only before the first join. Recheck if another game starts. The check does not reserve liquidity. A disconnected P10, missing two-way capacity, weekly plan, active games, outstanding returns, pending holds, inconsistent records or an incomplete venue hold require attention. After joining starts, follow the original game and the venue report. Never open a duplicate game to clear a warning.

## Deployment boundary

Keep the original phone origin, operator profile, database, wallet gateway and single worker unchanged. The optional listeners share that worker and the real venue profile. They do not need the operator's plaintext codes. Use the existing [private VPS installation](fiber-vps.md) with the approved Tailscale name and a separate Linux production build at `field/base`, including the trial scripts and locked dependencies.

| Entry | Access |
| --- | --- |
| Port 8756 | Private venue desk, including single-seat code retrieval after a grant |
| Port 8743 | Existing private P10 invitation |
| Port 8744 | Existing private browser wallet |
| Port 5299 | Loopback web build with payments disabled |
| Port 8755 | Loopback HTTPS team service, one venue profile, managed seats only |
| Port 8757 | TLS relay bound to the Docker bridge, accepting the Caddy container address only |
| www.usequorate.xyz | Public game links, scoped team API and required assets |

Run `bash scripts/pilot/trial-vps.sh start` once on that host. The script does not republish the proxy or update running containers. Keep private files owner-only. Before enabling public traffic, check the pinned TLS connection, private desk and signed-out response. Use [the www block](../scripts/pilot/team.caddyfile) with the base64 DER of the trial's public certificate in place of `TEAM_CERTIFICATE_DER`. Preserve the other site blocks. Follow the Caddy instructions for [upstream trust](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy) and [configuration reloads](https://caddyserver.com/docs/command-line#caddy-reload). Retain the original configuration for rollback.

Only the exact game path, production assets and game-scoped team API reach the listener. Never put the staff desk, payment API, access codes or wallet gateway behind the public proxy. The team session is bound to the public origin, game and seat. Explicit player actions are limited to joining, leaving and claiming a return. Keep real roles and codes out of synthetic tests. Verify the public homepage redirect and the separate live demo after each change. If the proxy or bridge address changes, recheck both bindings. Renew the internal certificate before its 90-day expiry and refresh the private desk after its Tailscale certificate rotates. Replace only the trial containers during maintenance, preserving all profiles, channels and records. Leave players a working route to their receipts until returns are complete.

## Rehearsal and evidence

Run `pnpm test:payments` for the [ten-seat rehearsal](../tests/field-trial.integration.ts), [gateway isolation](../tests/team-phone.integration.ts), [desk permissions](../tests/desk.integration.ts) and [readiness cases](../scripts/pilot/trial-preflight.integration.mjs). Set `QUORATE_TEST_WEB_PORT` to a local production build to include Chromium and WebKit HTTPS flows. Tests use disposable databases and simulated wallets. The lost-reply scenario checks ten passes, their invalidation on cancellation, 20 payment records and zero residual balances across 11 accounts.

Record the actual player and venue outcomes separately. Track people invited, who opened, who joined unaided, verified holds, confirmed places, check-ins and any help given. Record who controlled the wallets and how real fees were paid. Report cancelled or incomplete attempts alongside successes. A test wallet count cannot establish attendance or independent custody.
