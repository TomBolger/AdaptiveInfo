#!/bin/sh
# Converts icons/svg/*.svg to resources/icons/*.pdc with PebbleOS's svg2pdc (tools/generate_pdcs).
set -e
FW=${1:?usage: icons/build.sh /path/to/PebbleOS}
HERE=$(cd "$(dirname "$0")/.." && pwd)
for f in "$HERE"/icons/svg/*.svg; do
  b=$(basename "$f" .svg); b=${b#Pebble_25x25_}; b=${b#AI_25x25_}
  b=$(echo "$b" | tr 'A-Z' 'a-z')
  (cd "$FW/tools" && python3 -m generate_pdcs.pdc_gen -o "$HERE/resources/icons/$b.pdc" "$f")
done
