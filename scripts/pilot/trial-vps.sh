#!/usr/bin/env bash
# Start isolated, opt-in trial listeners on an existing provisioned pilot.
# This script never opens a channel, signs a payment, or starts a worker.
set -euo pipefail
umask 077
cd "$HOME/.local/share/quorate-pilot"
base="$PWD/field/base"
trial="$PWD/field/settings"
pilot="$PWD/pilot"
node_image=node:24.14.1-bookworm
test -s "$base/apps/web/.next/BUILD_ID"
test -s "$pilot/device/user/venue.json"
common=(--user "$(id -u):$(id -g)" --network container:quorate-tail --init
  --cap-drop ALL --security-opt no-new-privileges --read-only --pids-limit 100
  --log-opt max-size=4m --log-opt max-file=2)
app=(-v "$base:/app:ro" -w /app -e HOME=/tmp -e NEXT_TELEMETRY_DISABLED=1)
database=(-v "$PWD/socket:/socket:ro" -e PGHOST=/socket -e PGUSER=quorate -e PGPORT=5432
  -v "$pilot/device/user/venue.json:/venue.json:ro")

case "${1:-}" in
  check)
    exec docker run --rm "${common[@]}" "${app[@]}" "${database[@]}" --memory=300m \
      -v "$pilot/device/user/profile.json:/practice.json:ro" -v "$pilot/judge/profile.json:/judge.json:ro" \
      -e QUORATE_FIBER_CONFIG=/venue.json -e QUORATE_PRACTICE_CONFIG=/practice.json \
      -e QUORATE_JUDGE_CONFIG=/judge.json "$node_image" node scripts/pilot/trial-preflight.mjs
    ;;
  start) ;;
  *) echo 'Run with start or check.' >&2; exit 2 ;;
esac

mkdir -p "$trial"
test -s "$pilot/tls.key" && test -s "$pilot/tls.crt" || exit 1
bridge() {
  docker inspect -f '{{(index .NetworkSettings.Networks "quorate-public").IPAddress}}' "$1"
}
address=$(bridge quorate-tail)
proxy=$(bridge quorate-public-caddy)
test -n "$address" && test -n "$proxy" || exit 1
if [[ ! -e "$trial/internal.pem" && ! -e "$trial/internal-key.pem" ]]; then
  openssl req -newkey rsa:2048 -nodes -x509 -days 90 -subj /CN=team-desk.internal \
    -addext subjectAltName=DNS:team-desk.internal -keyout "$trial/internal-key.pem" -out "$trial/internal.pem" 2>/dev/null
fi
openssl x509 -in "$trial/internal.pem" -noout -checkend 604800 >/dev/null
python3 - <<'PY'
import json, pathlib, ipaddress
base = pathlib.Path('field/settings')
cfg = json.loads(pathlib.Path('pilot/device/user/venue.json.https').read_text())
if ipaddress.ip_address(cfg['bind']) not in ipaddress.ip_network('100.64.0.0/10') or not cfg['origin'].endswith('.ts.net:8750'):
    raise SystemExit('Check the private desk configuration.')
common = dict(certificate='/tls.crt', key='/tls.key', webPort=5299, publicTeamOrigin='https://www.usequorate.xyz')
settings = {
    'desk': dict(common, bind=cfg['bind'], origin=cfg['origin'].replace(':8750', ':8756'), profile='/venue.json'),
    'team': dict(common, bind='127.0.0.1', listenPort=8755, profiles=['/venue.json'])
}
for role, value in settings.items():
    dest = base / (role + '.json')
    if not dest.exists():
        with dest.open('x') as out:
            json.dump(value, out)
    if json.loads(dest.read_text()) != value:
        raise SystemExit('The trial listener configuration changed.')
PY

start() {
  local name="quorate-field-$1"
  shift
  if docker inspect "$name" >/dev/null 2>&1; then
    test "$(docker inspect -f '{{.State.Running}}' "$name")" = true
    return
  fi
  docker run -d --restart unless-stopped --name "$name" "${common[@]}" "$@" >/dev/null
}

start web "${app[@]}" --memory=480m --tmpfs /app/apps/web/.next/cache:rw,noexec,nosuid,size=64m,uid="$(id -u)" \
  "$node_image" node apps/web/node_modules/next/dist/bin/next start apps/web -H 127.0.0.1 -p 5299
for role in team desk; do
  source=index
  key="$trial/internal-key.pem"
  cert="$trial/internal.pem"
  if [[ $role = desk ]]; then source=desk; key="$pilot/tls.key"; cert="$pilot/tls.crt"; fi
  start "$role" "${app[@]}" "${database[@]}" --memory=280m -e QUORATE_ENABLE_TESTNET=1 \
    -v "$trial/$role.json:/settings.json:ro" -v "$key:/tls.key:ro" -v "$cert:/tls.crt:ro" \
    "$node_image" node "apps/web/server/phone/$source.ts" /settings.json
done
start forward --memory=128m -v "$base/scripts/pilot/trial-forward.mjs:/forward.mjs:ro" \
  -e TRIAL_BRIDGE="$address" -e TRIAL_PROXY="$proxy" "$node_image" node /forward.mjs
