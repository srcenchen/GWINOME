#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../../.."
src=src/experiments/gtk3-live
build=work/gtk3-live
mkdir -p "$build"
rustc --edition 2024 --test -O "$src/track.rs" -o "$build/track-test"
"$build/track-test"
rustc --edition 2024 --crate-type staticlib -C relocation-model=pic -C panic=abort -C opt-level=3 -C codegen-units=1 "$src/track.rs" -o "$build/libtrack.a"
cc -std=c11 -fPIC -fvisibility=hidden -shared -O2 -Wall -Wextra -Werror -Wno-unused-parameter -Wl,-z,defs,-z,relro,-z,now,--exclude-libs,ALL -o "$build/libwinbook.next" "$src/module.c" "$build/libtrack.a" $(pkg-config --cflags --libs gtk+-3.0 gmodule-2.0) -lm
strip --strip-unneeded "$build/libwinbook.next"
mv "$build/libwinbook.next" "$build/libwinbook.so"
nm -D --defined-only "$build/libwinbook.so"
