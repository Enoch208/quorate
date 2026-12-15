#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p public/art
if [ "$(uname -s)" = Darwin ]; then
  export SDKROOT="${SDKROOT:-$(xcrun --sdk macosx --show-sdk-path)}"
fi
${CXX:-c++} -std=c++17 -pthread -O3 -Wall -Wextra -Werror art/render.cpp $(pkg-config --cflags --libs libwebp) -o "$work/draw"
"$work/draw" | ffmpeg -hide_banner -loglevel error -f rawvideo -pixel_format rgb24 -video_size 1600x1000 \
  -framerate 30 -i pipe:0 -an -vf "scale=out_color_matrix=bt709,format=yuv420p" -colorspace bt709 \
  -c:v libx264 -threads 4 -preset medium -crf 19 -movflags +faststart "$work/dawn.mp4"
mv "$work/dawn.mp4" public/art/dawn.mp4
${CXX:-c++} -std=c++17 -O3 -Wall -Wextra -Werror art/rebate.cpp $(pkg-config --cflags --libs libwebp) -o "$work/rebate"
"$work/rebate"
