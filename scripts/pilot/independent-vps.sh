#!/usr/bin/env bash
# Install alongside a provisioned field trial. No operator HTTP or node RPC
# listener is published here. Pin public TLS separately at the existing proxy.
set -euo pipefail
umask 077
cd "$HOME/.local/share/quorate-pilot"
dir="$PWD/independent"
base="$dir/base"
pilot="$PWD/pilot"
image=node:24.14.1-bookworm
test -s "$base/apps/web/.next/BUILD_ID"
test -s "$pilot/device/user/venue.json"
common=(--user "$(id -u):$(id -g)" --network container:quorate-tail --init
  --cap-drop ALL --security-opt no-new-privileges --read-only --pids-limit 120
  --log-opt max-size=4m --log-opt max-file=2)
app=(-v "$base:/app:ro" -w /app -e NEXT_TELEMETRY_DISABLED=1)
live=(-e QUORATE_ENABLE_TESTNET=1)
db=(-v "$PWD/socket:/socket:ro" -e PGHOST=/socket -e PGUSER=quorate -e PGPORT=5432)
source=(-v "$pilot/nodes/profile.json:/pilot/nodes/profile.json:ro")
legacy=(-v "$pilot/device/user/venue.json:/legacy.json:ro")
wallets=(-v "$dir/wallets:/wallets")
state=(-v "$dir/state:/state")
internal=(-v "$dir/internal.pem:/internal.pem:ro" -v "$dir/internal-key.pem:/internal-key.pem:ro")
profile=(-e QUORATE_FIBER_CONFIG=/state/independent.json)
operator=(-v "$pilot/nodes/V/ckb/key:/pilot/nodes/V/ckb/key:ro" -v "$pilot/nodes/testnet.json:/pilot/nodes/testnet.json:ro"
  -v "$pilot/addresses.txt:/pilot/addresses.txt:ro" -v "$pilot/.config/quorate-testnet/node-master:/pilot/.config/quorate-testnet/node-master:ro"
  -v "$dir/operations:/pilot/operations:ro" -v "$pilot/operations/node_modules:/pilot/operations/node_modules:ro"
  -e HOME=/pilot -e Q=/pilot -e QUORATE_FIBER_CONFIG=/pilot/nodes/profile.json)
case "${1:-}" in
  init)
    test ! -e "$dir/state" && test ! -e "$dir/wallets" || exit 1
    mkdir "$dir/state" "$dir/wallets" "$dir/published" "$dir/operations" "$dir/operations/node_modules"
    cp "$pilot/operations/tools.mjs" "$dir/operations/"
    openssl req -newkey rsa:2048 -nodes -x509 -days 90 -subj /CN=independent.internal \
      -addext subjectAltName=DNS:independent.internal -keyout "$dir/internal-key.pem" -out "$dir/internal.pem" 2>/dev/null
    # Export just the existing private pilot's pinned signer adapter. The
    # original sponsor, user wallet, node keys and RPC settings stay unchanged.
    sponsor="$pilot/operations/device-sponsor.mjs"
    test "$(sha256sum "$sponsor" | cut -d' ' -f1)" = 11ddc8bc6c26a8fa4b7992544498959c53400ea49eed0d6a1378763583743fca
    sed '/^async function run()/,$d' "$sponsor" >"$dir/operations/venue-signer.mjs"
    echo "export { ccc, openLocalSigner, check, rpc, url }; export { p } from './tools.mjs'" >>"$dir/operations/venue-signer.mjs"
    python3 - <<'PY'
import json, pathlib
base = pathlib.Path('independent')
legacy = json.loads(pathlib.Path('pilot/device/user/venue.json.https').read_text())
assert legacy['origin'].endswith('.ts.net:8750')
cfg = dict(bind='127.0.0.1', listenPort=8762, certificate='/internal.pem', key='/internal-key.pem',
           webPort=5301, publicTeamOrigin='https://www.usequorate.xyz')
for role, profiles in [('managed', ['/legacy.json']), ('both', ['/legacy.json', '/state/independent.json'])]:
    (base / (role + '.json')).write_text(json.dumps(dict(cfg, profiles=profiles)))
desk = dict(origin=legacy['origin'].replace(':8750', ':8764'), bind=legacy['bind'], webPort=5301,
            profile='/state/independent.json', certificate='/tls.crt', key='/tls.key', publicTeamOrigin=cfg['publicTeamOrigin'])
(base / 'desk.json').write_text(json.dumps(desk))
PY
    exec docker run --rm "${common[@]}" "${app[@]}" "${live[@]}" "${source[@]}" "${wallets[@]}" "${state[@]}" \
      "$image" node scripts/pilot/independent.mjs init "$2"
    ;;
  check|audit)
    args=(scripts/pilot/independent.mjs check)
    if [[ $1 = audit ]]; then args=(apps/web/server/device/audit.ts --commitments --independent /wallets); fi
    exec docker run --rm "${common[@]}" "${app[@]}" "${live[@]}" "${db[@]}" "${profile[@]}" -v "$dir/published:/published:ro" \
      -v "$dir/wallets:/wallets:ro" -v "$dir/published:/state:ro" "$image" node "${args[@]}"
    ;;
  start) ;;
  *) echo 'Run init <wallet origin>, start, check or audit.' >&2; exit 2 ;;
esac
bridge() { docker inspect -f '{{(index .NetworkSettings.Networks "quorate-public").IPAddress}}' "$1"; }
address=$(bridge quorate-tail)
proxy=$(bridge quorate-public-caddy)
test -n "$address" && test -n "$proxy" && test -s "$dir/state/settings.json" || exit 1
openssl x509 -in "$dir/internal.pem" -noout -checkend 604800 >/dev/null
start() {
  local name="quorate-independent-$1"
  shift
  if docker inspect "$name" >/dev/null 2>&1; then
    test "$(docker inspect -f '{{.State.Running}}' "$name")" = true
    return
  fi
  docker run -d --restart unless-stopped --name "$name" "${common[@]}" "$@" >/dev/null
}
start web "${app[@]}" --memory=440m --tmpfs /app/apps/web/.next/cache:rw,noexec,nosuid,size=64m,uid="$(id -u)" \
  "$image" node apps/web/node_modules/next/dist/bin/next start apps/web -H 127.0.0.1 -p 5301
start wallet "${app[@]}" "${live[@]}" "${internal[@]}" "${wallets[@]}" --memory=450m "$image" \
  node apps/web/server/device/index.ts --independent /wallets/P{01..10}.json
start sponsor "${app[@]}" "${live[@]}" "${wallets[@]}" "${state[@]}" "${source[@]}" "${legacy[@]}" "${operator[@]}" \
  -v "$dir/published:/published" --memory=520m "$image" sh -ec 'node scripts/pilot/independent.mjs supervise && exec sleep infinity'
start invitations "${app[@]}" "${live[@]}" "${db[@]}" "${internal[@]}" "${legacy[@]}" \
  -v "$dir/managed.json:/managed.json:ro" -v "$dir/both.json:/both.json:ro" -v "$dir/desk.json:/desk.json:ro" \
  -v "$pilot/tls.crt:/tls.crt:ro" -v "$pilot/tls.key:/tls.key:ro" -v "$dir/published:/state:ro" \
  --memory=300m "$image" node scripts/pilot/independent-listener.mjs
start worker "${app[@]}" "${live[@]}" "${db[@]}" "${profile[@]}" -v "$dir/published:/state:ro" --memory=300m \
  "$image" sh -ec 'until test -s /state/independent.json; do sleep 2; done; exec node apps/web/server/payments/worker.ts worker'
for route in independent wallet; do
  start "$route-forward" -v "$base/scripts/pilot/trial-forward.mjs:/forward.mjs:ro" --memory=100m \
    -e TRIAL_BRIDGE="$address" -e TRIAL_PROXY="$proxy" -e TRIAL_ROUTE="$route" "$image" node /forward.mjs
done
