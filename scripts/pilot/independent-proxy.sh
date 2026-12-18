#!/usr/bin/env bash
# Install only the two public listeners alongside the existing field trial.
# Keep the original config for rollback. Do not overwrite unrelated proxy edits.
set -euo pipefail
umask 077
cd "$HOME/.local/share/quorate-pilot/independent"
active="$HOME/quorate-public/Caddyfile"
port=quorate-independent-port
caddy=quorate-public-caddy
test -s internal.pem && test -s "$active"
if [[ ! -f before.caddyfile ]]; then cp "$active" before.caddyfile; fi
openssl x509 -in internal.pem -outform DER | base64 -w0 >public.der
python3 - <<'PY'
from pathlib import Path
import json, re
site = json.loads(Path('wallets/P01.json').read_text())['origin']
assert site in ('https://usequorate.xyz:8443', 'https://wallet.usequorate.xyz')
cert = Path('public.der').read_text()
old = Path('before.caddyfile').read_text()
assert old.count('www.usequorate.xyz {') == 1 and old.count('quorate-tail:8757') == 1
start = old.index('www.usequorate.xyz {')
end = old.index('\n}', start)
section = old[start:end]
assert 'tls_server_name team-desk.internal' in section and section.count('trust_der ') == 1
section = section.replace('quorate-tail:8757', 'quorate-tail:8763').replace('team-desk.internal', 'independent.internal')
section = re.sub(r'trust_der [^\s]+', 'trust_der ' + cert, section)
new = old[:start] + section + old[end:]
if site.endswith(':8443'):
    # Browser cookies are shared across ports. Strip the dedicated cookie on
    # its way to the marketing app, including when another cookie precedes it.
    target = 'reverse_proxy quorate-public-web:5240'
    assert new.count(target) == 1
    new = new.replace(target, target + ' {\n\t\theader_up Cookie "(^|; *)__Host-device-8443=[^;]*" ""\n\t}')
wallet = Path('base/scripts/pilot/independent.caddyfile').read_text()
wallet = wallet.replace('WALLET_ORIGIN', site).replace('INDEPENDENT_CERTIFICATE_DER', cert)
Path('combined.caddyfile').write_text(new + '\n' + wallet)
PY
cmp -s before.caddyfile "$active" || cmp -s combined.caddyfile "$active" || exit 1
docker exec -i "$caddy" caddy validate --config - --adapter caddyfile <combined.caddyfile >validation.log 2>&1
if grep -Fq 'https://usequorate.xyz:8443 {' combined.caddyfile; then
  if ! docker inspect "$port" >/dev/null 2>&1; then
    docker run -d --restart unless-stopped --name "$port" --network quorate-public --user "$(id -u):$(id -g)" \
      --init --cap-drop ALL --security-opt no-new-privileges --read-only --pids-limit 64 --memory=96m \
      --log-opt max-size=4m --log-opt max-file=2 -p 8443:8443 -v "$PWD/base/scripts/pilot/wallet-port.mjs:/wallet-port.mjs:ro" \
      node:24.14.1-bookworm node /wallet-port.mjs >/dev/null
  fi
  test "$(docker inspect -f '{{.State.Running}}' "$port")" = true
fi
docker exec -i "$caddy" caddy reload --config - --adapter caddyfile <combined.caddyfile >reload.log 2>&1
# Preserve the inode mounted by the running Caddy container.
cat combined.caddyfile >"$active"
