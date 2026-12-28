#!/usr/bin/env bash
set -eu
src=$(cd "$(dirname "$0")" && pwd -P)
version=${GWINOME_CONTROL_CENTER_VERSION:-51.2.1}
case $version in 50.3|51.2.1) ;; *) echo "Unsupported control center: $version" >&2; exit 1 ;; esac
tag=gnome-control-center-$version
cd "$src/../../../work/rail"
build="build-$version"
python3 "$src/../settings-motion/patch.py"
python3 "$src/patch.py"
export CARGO_TARGET_DIR="$PWD/../personal/target"
cargo build --manifest-path "$src/personal/Cargo.toml" --release --locked --offline
cp "$CARGO_TARGET_DIR/release/libpersonal.a" "$tag"/shell/
mkdir -p ../setting-home
{
 echo "#[path=\"$src/../../native/shared/indicator.rs\"] mod rail;"
 echo "#[path=\"$src/depth.rs\"] mod depth;"
 echo "#[path=\"$src/routes.rs\"] mod routes;"
} >../setting-home/root.rs
rustc --edition=2024 --test ../setting-home/root.rs -o ../setting-home/model-test
../setting-home/model-test
rustc --edition=2024 --crate-type lib --emit=obj -C opt-level=3 -C panic=abort -C relocation-model=pic ../setting-home/root.rs -o "$tag"/shell/indicator.o
if [ ! -f "$build/build.ninja" ]; then
  meson setup "$build" "$tag" --prefix=/usr --libexecdir=lib --wrap-mode=nodownload -Dtests=false -Dsnap=true -Dmalcontent=true -Dbuildtype=release "$@"
fi
nice -n 10 ninja -C "$build" -j5 shell/gnome-control-center
cp "$build"/shell/gnome-control-center ../setting-home/gnome-control-center
strip --strip-unneeded ../setting-home/gnome-control-center
