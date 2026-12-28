#!/usr/bin/env bash
set -eu
src=$(cd "$(dirname "$0")" && pwd -P)
cd "$src/../../../work/rail"
export CARGO_TARGET_DIR="$PWD/../personal/target"
cargo build --manifest-path "$src/personal/Cargo.toml" --release --locked --offline
cp "$CARGO_TARGET_DIR/release/libpersonal.a" gnome-control-center-51.2.1/shell/
mkdir -p ../setting-home
{
 echo "#[path=\"$src/../../native/shared/indicator.rs\"] mod rail;"
 echo "#[path=\"$src/depth.rs\"] mod depth;"
 echo "#[path=\"$src/routes.rs\"] mod routes;"
} >../setting-home/root.rs
rustc --edition=2024 --test ../setting-home/root.rs -o ../setting-home/model-test
../setting-home/model-test
rustc --edition=2024 --crate-type lib --emit=obj -C opt-level=3 -C panic=abort -C relocation-model=pic ../setting-home/root.rs -o gnome-control-center-51.2.1/shell/indicator.o
python3 "$src/../settings-motion/patch.py"
python3 "$src/patch.py"
if [ ! -f build/build.ninja ]; then
  meson setup build gnome-control-center-51.2.1 --prefix=/usr --libexecdir=lib --wrap-mode=nodownload -Dtests=false -Dsnap=true -Dmalcontent=true -Dbuildtype=release
fi
nice -n 10 ninja -C build -j5 shell/gnome-control-center
cp build/shell/gnome-control-center ../setting-home/gnome-control-center
strip --strip-unneeded ../setting-home/gnome-control-center
