#!/bin/sh
set -eu
umask 077
here="$(CDPATH='' cd "$(dirname "$0")" && pwd)"
: "${QUORATE_FIBER_SOURCE:?Set QUORATE_FIBER_SOURCE to the reviewed Fiber 0.11.0-rc2 checkout}"
source_root="$(CDPATH='' cd "$QUORATE_FIBER_SOURCE" && pwd)"
work="$(mktemp -d "${TMPDIR:-/tmp}/quorate-hosted.XXXXXXXX")"
trap 'rm -rf "$work"' EXIT
cp "$here/Cargo.toml" "$here/Cargo.lock" "$work/"
ln -s "$source_root" "$work/fiber"
ln -s "$here/src" "$work/src"
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$HOME/.cache/quorate-hosted/target}"
export CARGO_PROFILE_DEV_DEBUG=0
cd "$work"
if [ "${1:-}" = "--test" ]; then
    cargo +1.95.0 test --locked --offline -j 3
else
    cargo +1.95.0 build --locked --offline -j 3
    "$CARGO_TARGET_DIR/debug/quorate-hosted-client" "$@"
fi
