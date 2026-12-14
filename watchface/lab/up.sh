#!/bin/bash
# Makes sure the lab's emulator is up for a platform (default gabbro): qemu booted, and its phone
# side (pypkjs) running on its own, detached, logging to lab/out/pypkjs-<platform>.log. Safe to run
# again: it only starts what isn't running.
cd "$(dirname "$0")/.."
PLAT=${1:-gabbro}
PY=$HOME/.local/share/uv/tools/pebble-tool/bin/python
export PATH=$HOME/.local/bin:$PATH SDL_VIDEODRIVER=dummy PEBBLE_QEMU_PATH=$HOME/.local/share/pebble-sdk/SDKs/4.44/toolchain/bin/qemu-pebble
mkdir -p lab/out
[ -f lab/build-render/build/build-render.pbw ] || lab/build-render.sh
alive() { [ -n "$1" ] && kill -0 "$1" 2>/dev/null; }
field() { $PY -c "import json,sys; d=json.load(open('/tmp/pb-emulator.json')); print(d['$PLAT']['4.44']$1)" 2>/dev/null; }
if ! alive "$(field "['qemu']['pid']")"; then
  echo "booting $PLAT (a minute or two)"
  setsid nohup pebble install --emulator $PLAT lab/build-render/build/build-render.pbw > lab/out/boot-$PLAT.log 2>&1 < /dev/null &
  for i in $(seq 1 150); do grep -q "App install succeeded\|Installing app" lab/out/boot-$PLAT.log && alive "$(field "['qemu']['pid']")" && break; sleep 2; done
  sleep 5
fi
if ! alive "$(field "['pypkjs']['pid']")"; then
  pkill -f "pypkjs --qemu localhost:$(field "['qemu']['port']")"
  setsid nohup $PY -m pypkjs --qemu localhost:$(field "['qemu']['port']") --port $(field "['pypkjs']['port']") \
    --persist $HOME/.local/share/pebble-sdk/4.44/$PLAT > lab/out/pypkjs-$PLAT.log 2>&1 < /dev/null &
  NEW=$!
  $PY - <<PYEOF
import json; p='/tmp/pb-emulator.json'; d=json.load(open(p)); d['$PLAT']['4.44']['pypkjs']['pid']=$NEW; json.dump(d,open(p,'w'))
PYEOF
  sleep 3
fi
echo "$PLAT up: qemu $(field "['qemu']['pid']"), pypkjs $(field "['pypkjs']['pid']")"
