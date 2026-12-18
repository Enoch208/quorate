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
encode=(-an -colorspace bt709 -c:v libx264 -threads 4 -preset slow -movflags +faststart)
"$work/draw" | ffmpeg -hide_banner -loglevel error -f rawvideo -pixel_format rgb24 -video_size 1600x1000 \
  -framerate 30 -i pipe:0 \
  -filter_complex "[0:v]split=2[a][b];[a]scale=out_color_matrix=bt709,format=yuv420p[wide];[b]scale=960:600:out_color_matrix=bt709:flags=lanczos,format=yuv420p[small]" \
  -map "[wide]" "${encode[@]}" -crf 21 "$work/dawn.mp4" \
  -map "[small]" "${encode[@]}" -crf 22 "$work/dawn-mobile.mp4"
mv "$work/dawn.mp4" "$work/dawn-mobile.mp4" public/art/
${CXX:-c++} -std=c++17 -O3 -Wall -Wextra -Werror art/rebate.cpp $(pkg-config --cflags --libs libwebp) -o "$work/rebate"
"$work/rebate"
