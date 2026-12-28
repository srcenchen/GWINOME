#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-only
# Run a real IME against synthetic input in an isolated Wayland session.
set -euo pipefail
cd "$(dirname "$0")/.."
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$PWD/target}"
home=$(mktemp -d)
trap 'rm -r -- "$home"' EXIT
mkdir -m700 "$home/run"
env -i PATH="$PATH" LANG=C.UTF-8 HOME="$home" XDG_RUNTIME_DIR="$home/run" \
    GIO_USE_VFS=local GSETTINGS_BACKEND=keyfile XDG_CURRENT_DESKTOP=GNOME XDG_SESSION_TYPE=wayland \
    CARGO_HOME="${CARGO_HOME:-$HOME/.cargo}" RUSTUP_HOME="${RUSTUP_HOME:-$HOME/.rustup}" \
    CARGO_TARGET_DIR="$CARGO_TARGET_DIR" dbus-run-session -- bash -eu <<'TEST'
./install.sh --compat-50 --offline --with-fcitx
probe=$HOME/.local/share/gnome-shell/extensions/snip-test@local
mkdir "$probe"
cp tests/snip.js "$probe/extension.js"
echo '{"uuid":"snip-test@local","name":"Pinyin test","description":"Isolated input test","shell-version":["50","51"]}' >"$probe/metadata.json"
gsettings set org.gnome.shell enabled-extensions '["kimpanel@gwinome.local","taskbar-start@local","snip-test@local"]'
gsettings set org.gnome.desktop.interface enable-animations false
export GWINOME_SNIP_TEST=1 GWINOME_PINYIN_TEST=1 IBUS_ADDRESS="$DBUS_SESSION_BUS_ADDRESS"
export FCITX_ADDON_DIRS=$(PKG_CONFIG_SYSROOT_DIR=/ pkg-config --variable=libdir Fcitx5Core)/fcitx5:$HOME/.local/lib/fcitx5
fcitx5 -D --disable=wayland,xcb,waylandim,xim,cloudpinyin,classicui,notificationitem -u kimpanel >"$HOME/fcitx.log" 2>&1 &
ime=$!
trap 'kill "$ime" 2>/dev/null || true; wait "$ime" || true' EXIT
gdbus wait --session --timeout 6 org.fcitx.Fcitx5
if ! timeout 35s gnome-shell --headless --wayland --no-x11 --virtual-monitor 1600x1000 >"$HOME/shell.log" 2>&1 ||
   ! grep -q 'libpinyinanchor.so' "/proc/$ime/maps" ||
   ! grep 'Pinyin candidate test passed' "$HOME/shell.log"; then
    tail -20 "$HOME/fcitx.log"
    tail -50 "$HOME/shell.log"
    exit 1
fi
TEST
