#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
start=$SECONDS
fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

if [[ $# -gt 1 || ( $# -eq 1 && ${1:-} != --offline ) ]]
then
  fail 'Use bash scripts/review.sh [--offline].'
fi

for tool in node pnpm initdb pg_ctl
do
  command -v "$tool" >/dev/null || fail "Install $tool and put it on PATH. See docs/verification.md."
done
[[ $EUID -ne 0 ]] || fail 'PostgreSQL requires an ordinary user. Run without sudo.'
node -e 'process.exit(Number(process.versions.node.split(".")[0]) === 24 ? 0 : 1)' || fail 'Use Node.js 24.'
[[ "$(pnpm --version)" == "$(node -p 'require("./package.json").packageManager.split("@")[1]')" ]] ||
  fail 'Use the pnpm version in package.json.'
[[ -f tests/tutor.test.ts && -f tests/temporary-db.ts && -f pnpm-lock.yaml ]] || fail 'Use a complete source checkout.'
for key in "${!QUORATE_@}" "${!PG@}"
do
  unset "$key"
done
unset DATABASE_URL NODE_ENV NODE_OPTIONS
export QUORATE_ENABLE_TESTNET=0 NEXT_TELEMETRY_DISABLED=1 CI=1
printf 'Local review with simulated wallets and a temporary PostgreSQL cluster. Live payments disabled.\n'
node --version
pnpm --version
pg_ctl --version
pnpm install --frozen-lockfile --ignore-scripts "$@"
printf 'Dependencies ready after %ss\n' "$((SECONDS - start))"
pnpm --dir apps/web exec next typegen
pnpm typecheck
pnpm lint
pnpm test
pnpm test:payments
pnpm build
printf 'Local simulation and production build passed in %ss. No Fiber transfers attempted.\n' "$((SECONDS - start))"
