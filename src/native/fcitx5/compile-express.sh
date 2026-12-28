#!/usr/bin/env bash
set -eu
src=$(cd "$(dirname "$0")" && pwd -P)
prefix="${1:-$src/../../../work/stage}"
mkdir -p "$prefix/.local/lib/fcitx5" "$prefix/.local/share/fcitx5/addon"
file="$prefix/.local/lib/fcitx5/libwinexpress.so"
g++ -std=c++20 -Wall -Wextra -O2 -fPIC -shared -Wl,-z,defs -fvisibility=hidden "$src/winexpress.cpp" $(pkg-config --cflags --libs Fcitx5Module Fcitx5Core) -o "$file.new"
mv "$file.new" "$file"
cp "$src"/winexpress.conf "$prefix/.local/share/fcitx5/addon/"
