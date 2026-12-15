#!/usr/bin/env bash
# Called by a user timer. Never log the Tailscale status (it may include an auth URL).
set -euo pipefail
umask 077
B="$HOME/.local/share/quorate-pilot"
cd "$B"
exec 9>refresh.lock
flock -n 9 || exit 0

running() {
  [[ "$(docker inspect -f '{{.State.Running}}' "$1" 2>/dev/null)" == true ]]
}
for service in tail db web device-nodes weekly-nodes; do
  running "quorate-$service" || docker start "quorate-$service" >/dev/null
done

# Pin both the network and the HTTPS origin. Changing either can strand browser keys.
docker exec quorate-tail tailscale status --json >status.private || true
trap 'rm -f status.private network.next pilot/tls.{crt,key}.next' EXIT
rm -f network.next
python3 - <<'PY'
import ipaddress, json, pathlib, re
state = json.loads(pathlib.Path('status.private').read_text())
if state.get('BackendState') != 'Running':
    raise SystemExit(0)
expected = pathlib.Path('pilot/tailnet.txt').read_text().strip()
host = state['Self']['DNSName'].lower().rstrip('.')
ips = [ip for ip in state['Self']['TailscaleIPs'] if ipaddress.ip_address(ip) in ipaddress.ip_network('100.64.0.0/10')]
if (len(ips) != 1 or not re.fullmatch(r'[a-z0-9-]+\.ts\.net', expected)
        or not re.fullmatch(r'quorate-pilot(?:-[0-9]+)?\.'+re.escape(expected),host)
        or host not in (state.get('CertDomains') or [])):
    raise SystemExit('Check the approved network and HTTPS domain.')
data = {'hostname': host, 'bind': ips[0]}
current = pathlib.Path('pilot/network.json')
if current.exists() and json.loads(current.read_text()) != data:
    raise SystemExit('The pinned phone origin or address changed.')
pathlib.Path('network.next').write_text(json.dumps(data))
PY
[[ -f network.next ]] || exit 0
mv network.next pilot/network.json
name=$(python3 -c 'import json;print(json.load(open("pilot/network.json"))["hostname"])')

valid() {
  local crt="pilot/tls.crt$1" key="pilot/tls.key$1"
  [[ -s "$crt" && -s "$key" ]] &&
    openssl x509 -in "$crt" -noout -checkend 604800 >/dev/null &&
    openssl verify -verify_hostname "$name" -untrusted "$crt" "$crt" >/dev/null &&
    cmp -s <(openssl x509 -in "$crt" -pubkey -noout) <(openssl pkey -in "$key" -pubout)
}
if ! valid ''; then
  docker exec quorate-tail tailscale cert --min-validity=336h \
    --cert-file=/tmp/qp.crt --key-file=/tmp/qp.key "$name" >/dev/null
  docker exec quorate-tail cat /tmp/qp.crt >pilot/tls.crt.next
  docker exec quorate-tail cat /tmp/qp.key >pilot/tls.key.next
  docker exec quorate-tail rm -f /tmp/qp.crt /tmp/qp.key
  valid .next
  mv pilot/tls.key.next pilot/tls.key
  mv pilot/tls.crt.next pilot/tls.crt
fi
if docker inspect quorate-pilot >/dev/null 2>&1; then
  if [[ ! -f loaded.crt ]] || ! cmp -s pilot/tls.crt loaded.crt; then
    docker restart -t 20 quorate-pilot >/dev/null
  elif ! running quorate-pilot; then
    docker start quorate-pilot >/dev/null
  fi
else
  docker run -d --name quorate-pilot --restart unless-stopped --stop-timeout 20 \
    --user "$(id -u):$(id -g)" --network container:quorate-tail --init \
    --cap-drop ALL --security-opt no-new-privileges --read-only \
    --log-opt max-size=10m --log-opt max-file=3 \
    -v "$B/app:/app:ro" -w /app -v "$B/socket:/socket" -v "$B/pilot:/pilot" \
    -v "$B/pilot/nodes:/pilot/nodes:ro" -v "$B/pilot/weekly-mobile/nodes:/pilot/weekly-mobile/nodes:ro" \
    -v "$B/pilot/operations:/pilot/operations:ro" -v "$B/pilot/.config:/pilot/.config:ro" \
    -e Q=/pilot -e HOME=/pilot -e PGHOST=/socket -e PGUSER=quorate -e PGPORT=5432 \
    -e QUORATE_FIBER_CONFIG=/pilot/nodes/profile.json -e QUORATE_ENABLE_TESTNET=1 \
    -e QUORATE_RENEW_UNUSED_PAIRING=1 node:24.14.1-bookworm node scripts/pilot/host.mjs >/dev/null
fi
cp pilot/tls.crt loaded.crt
