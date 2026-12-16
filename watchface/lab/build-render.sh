#!/bin/bash
# Builds the face with the lab's stub phone side, into lab/build-render (gitignored).
set -e
cd "$(dirname "$0")/.."
export PATH=$HOME/.local/bin:$PATH
rm -rf lab/build-render && mkdir -p lab/build-render
cp -r package.json wscript resources src lab/build-render/ 2>/dev/null || cp -r package.json resources src lab/build-render/
[ -f wscript ] && cp wscript lab/build-render/
cp config.html lab/build-render/
sed -i "1a #define LAB_TRACE 1" lab/build-render/src/c/common.h
# LAB_MENU=1 lab/build-render.sh: the face opens a chat in the shake menu by itself and holds it (menu.c)
[ -n "$LAB_MENU" ] && sed -i "1a #define LAB_MENU 1" lab/build-render/src/c/common.h
rm -rf lab/build-render/src/pkjs && mkdir -p lab/build-render/src/pkjs && cp lab/stub.js lab/build-render/src/pkjs/index.js
cd lab/build-render && pebble build > build.log 2>&1 || { tail -20 build.log; exit 1; }
echo built lab/build-render/build/build-render.pbw
