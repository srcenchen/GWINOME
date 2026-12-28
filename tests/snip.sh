#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-only
set -euo pipefail
cd "$(dirname "$0")/.."
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$PWD/target}"
cargo build --locked --manifest-path src/native/winbar/Cargo.toml --bin winbar
home=$(mktemp -d)
trap 'rm -r -- "$home"' EXIT
ext="$home/.local/share/gnome-shell/extensions"
mkdir -m700 -p "$ext/snip-test@local" "$home/run"
python3 -B - "$ext/taskbar-start@local" <<'PY'
from pathlib import Path
import sys
from scripts import dependencies
from scripts.install import build_extension
build_extension('taskbar', Path(sys.argv[1]), compat50=dependencies.check_shell(True) == '50')
PY
cp "$CARGO_TARGET_DIR/debug/winbar" "$ext/taskbar-start@local/"
cp tests/snip.js "$ext/snip-test@local/extension.js"
cp tests/desktop.js "$ext/snip-test@local/"
cat >"$ext/snip-test@local/metadata.json" <<'JSON'
{"uuid":"snip-test@local","name":"Snip test","description":"Isolated annotation test","shell-version":["50","51"]}
JSON

# The virtual keyboard, clipboard and PNG output belong to the test Shell.
if ! env -i PATH="$PATH" HOME="$home" XDG_RUNTIME_DIR="$home/run" GSETTINGS_BACKEND=keyfile \
    LANG=C.UTF-8 GWINOME_SNIP_TEST=1 timeout 30s dbus-run-session -- bash -eu -c '
        gsettings set org.gnome.shell enabled-extensions "[\"taskbar-start@local\",\"snip-test@local\"]"
        gsettings set org.gnome.desktop.interface enable-animations false
        exec gnome-shell --headless --wayland --no-x11 --virtual-monitor 1600x1000
    ' >"$home/log" 2>&1 || ! grep 'Panel blur test passed' "$home/log" ||
    ! grep 'Snip annotation test passed' "$home/log"; then
    tail -50 "$home/log"
    exit 1
fi
