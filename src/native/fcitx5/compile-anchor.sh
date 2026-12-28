#!/usr/bin/env bash
set -eu
src=$(cd "$(dirname "$0")" && pwd -P)
prefix="${1:-$src/../../../work/stage}"
mkdir -p "$prefix/.local/lib/fcitx5" "$prefix/.local/share/fcitx5/addon"
g++ -std=c++20 -Wall -Wextra -O2 -fPIC -shared -Wl,-z,defs -fvisibility=hidden "$src/pinyinanchor.cpp" $(pkg-config --cflags --libs Fcitx5Core) -o "$prefix/.local/lib/fcitx5/libpinyinanchor.so.new"
mv "$prefix/.local/lib/fcitx5/libpinyinanchor.so.new" "$prefix/.local/lib/fcitx5/libpinyinanchor.so"
cp "$src"/pinyinanchor.conf "$prefix/.local/share/fcitx5/addon/"
