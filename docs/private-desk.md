# Use the private desk from a phone

Run one private HTTPS desk per practice or venue profile on the VPS. Each desk reads its own profile and calls the booking service directly. Both desks can share a production web build listening on loopback with testnet actions disabled. The web process supplies only pages and static assets. The worker, player invitation and signing wallet keep their own processes and origins.

## Start a desk

Create an owner-only settings file with these fields. Use absolute file paths.

| Field | Value |
| --- | --- |
| `bind` | The VPS Tailscale IPv4 address. Loopback is also accepted for local tests. |
| `origin` | The invitation hostname on a separate HTTPS port above 1023, with no trailing slash. Give each desk a different port. |
| `profile` | The private booking profile used by the matching worker, including both phone and wallet origins. Use either a practice profile or an operator desk. |
| `certificate` and `key` | The trusted HTTPS certificate for that hostname and its owner-only private key. |
| `webPort` | The numeric loopback port for the production web app. |

Restrict each desk port to the intended staff or participants in the tailnet. Keep database, web, wallet RPC and worker ports private. Start each service with `QUORATE_ENABLE_TESTNET=1 pnpm fiber:desk "$DESK_FILE"`. The managed weekly node configuration stays on its worker.

## On the phone

Open the desk origin on Tailscale. The root redirects to `/dashboard/testnet`. Use the existing access code for that profile. The desk signs out on **Disconnect**, after 12 hours or when it restarts. Return to the same desk and invitation to resume.

- **Practice** — Use the practice code to publish as P01. Switch to V, grant the practice slot and switch back to P01. Review the nine practice players and the total before authorising any holds. Practice uses test CKB and a simulated calendar.
- **Venue** — Each person signs in with their own code. V offers the slot and P01 publishes the invitation. V must block the real calendar and [record the hold and final decision](venue.md). Only the practice code enables role switching.
- **P10** — Use **Copy phone link** and open the separate invitation. The signing wallet stays on its own origin. Neither desk accepts P10 credentials or allows switching to P10.

The HTTPS allowlist includes the dashboard route above, `/dashboard/testnet/<game-id>`, approved production assets, the fixture image and same-origin requests to `/api/testnet` with an optional game ID. The desk rejects forwarded requests and other routes. It never forwards cookies, access codes or API calls to the web build.

## Verify locally

Run `node --test tests/desk.integration.ts` with PostgreSQL tools and OpenSSL installed. To exercise both desks from mobile-sized Chromium and WebKit, set `QUORATE_TEST_WEB_PORT` to a running production build's loopback port before running the same command. The tests create disposable profiles, certificates and an isolated database. They never dispatch payments or contact an external calendar.
