#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p public/art
if [ "$(uname -s)" = Darwin ]; then
  export SDKROOT="${SDKROOT:-$(xcrun --sdk macosx --show-sdk-path)}"
fi
${CXX:-c++} -std=c++17 -O2 -Wall -Wextra -Werror art/render.cpp $(pkg-config --cflags --libs libwebp) -o "$work/draw"
"$work/draw"
