#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-only
# Requires cached Rust dependencies and the full desktop build dependencies.
set -euo pipefail
cd "$(dirname "$0")/.."
home=$(mktemp -d)
trap 'rm -r -- "$home"' EXIT
mkdir -m700 "$home/run"
env -i PATH="$PATH" LANG=C.UTF-8 HOME="$home" XDG_RUNTIME_DIR="$home/run" \
    GIO_USE_VFS=local GSETTINGS_BACKEND=keyfile \
    CARGO_HOME="${CARGO_HOME:-$HOME/.cargo}" RUSTUP_HOME="${RUSTUP_HOME:-$HOME/.rustup}" \
    CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$PWD/target}" dbus-run-session -- bash -eu <<'TEST'
settings=org.gnome.desktop.interface
wm=org.gnome.desktop.wm.preferences
data=$HOME/.local/share
receipt=$HOME/.local/state/win11Theme/install.json
schemas=$data/gnome-shell/extensions/taskbar-start@local/schemas
gsettings set "$settings" icon-theme Before
gsettings set "$settings" cursor-size 36
gsettings set "$wm" button-layout close:
mkdir -p "$HOME/.config/gtk-4.0"
printf '[Settings]\ngtk-decoration-layout=close:\n' >"$HOME/.config/gtk-4.0/settings.ini"
./install.sh --check --all
test ! -e "$receipt"
test "$(gsettings get "$settings" icon-theme)" = "'Before'"
./install.sh --offline --with-gtk --with-fcitx --with-desktop
./install.sh --verify-appearance >"$HOME/appearance"
grep -Fx 'backdrop-source = scene' "$HOME/appearance"
grep -Fx "winbar-snip = ['<Super><Shift>s', '<Control><Alt>a']" "$HOME/appearance"
test "$(gsettings --schemadir "$schemas" get org.gnome.shell.extensions.winbar start-layout)" = "uint32 1"
test -s "$HOME/.local/lib/fcitx5/libpinyinanchor.so"
test -s "$data/fcitx5/addon/pinyinanchor.conf"
grep -qx 'PageSize=7' "$HOME/.config/fcitx5/conf/pinyin.conf"
grep -q '^FCITX_ADDON_DIRS=/' "$HOME/.config/environment.d/99-gwinome-fcitx5.conf"
if grep -q 'gtk-decoration-layout' "$HOME/.config/gtk-4.0/settings.ini"; then exit 1; fi
test -s "$data/icons/Win11/places/24/folder.svg"
test -s "$data/icons/Mac-Static/cursors/left_ptr"
test -s "$data/icons/Mac-Static/cursors_scalable/left_ptr/0.svg"
test -s "$data/themes/adw-gtk3/gtk-3.0/gtk.css"
test -L "$data/icons/Win11/places@2x"
test ! -e "$data/applications/local.winbar.Explorer.desktop"

gsettings set "$settings" cursor-size 42
gsettings --schemadir "$schemas" set org.gnome.shell.extensions.winbar winbar-snip "['<Super>F12']"
./install.sh --offline --all
test "$(gsettings get "$settings" cursor-size)" = 42
if ./install.sh --verify-appearance >"$HOME/differences" 2>&1; then exit 1; fi
grep -q 'cursor-size = 42' "$HOME/differences"
grep -Fq "winbar-snip = ['<Super>F12']" "$HOME/differences"
file=$data/icons/Mac-Static/index.theme
cp -p "$file" "$HOME/original"
echo '# user edit' >>"$file"
if ./install.sh --uninstall >"$HOME/conflicts" 2>&1; then exit 1; fi
grep -q '安装后被修改' "$HOME/conflicts"
test -s "$receipt"
cp -p "$HOME/original" "$file"

./install.sh --uninstall
test ! -e "$receipt"
test ! -e "$HOME/.local/lib/fcitx5/libpinyinanchor.so"
test ! -e "$HOME/.config/fcitx5/conf/pinyin.conf"
grep -qx 'gtk-decoration-layout=close:' "$HOME/.config/gtk-4.0/settings.ini"
test ! -e "$data/icons/Win11"
test ! -e "$data/icons/Mac-Static"
test ! -e "$data/themes/adw-gtk3"
test ! -e "$HOME/.config/gtk-4.0/gtk.css"
test "$(gsettings get "$settings" icon-theme)" = "'Before'"
test "$(gsettings get "$settings" cursor-size)" = 42
test "$(gsettings get "$wm" button-layout)" = "'close:'"
gjs -c 'const s=imports.gi.Gio.Settings.new("org.gnome.desktop.interface");
    for (const k of ["gtk-theme","color-scheme","accent-color","cursor-theme"])
        if(s.get_user_value(k)!==null)throw Error(k);'
echo 'Appearance lifecycle test passed'
TEST
