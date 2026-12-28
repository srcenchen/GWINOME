#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-only
set -euo pipefail
cd "$(dirname "$0")/.."
home=$(mktemp -d)
trap 'rm -r -- "$home"' EXIT
ext="$home/.local/share/gnome-shell/extensions/seam-test@local"
mkdir -m700 -p "$ext" "$home/run"
cp src/extensions/taskbar/windows/browserSeam.js "$ext/"
cp tests/browserSeam.js "$ext/extension.js"
cat >"$ext/metadata.json" <<'JSON'
{"uuid":"seam-test@local","name":"Seam test","description":"Isolated shader test","shell-version":["51"]}
JSON

# Never load the test extension or change settings in the user's session.
if ! env -i PATH="$PATH" HOME="$home" XDG_RUNTIME_DIR="$home/run" GSETTINGS_BACKEND=keyfile LANG=C.UTF-8 \
    timeout 20s dbus-run-session -- bash -eu -c '
        gsettings set org.gnome.shell enabled-extensions "[\"seam-test@local\"]"
        exec gnome-shell --headless --wayland --no-x11 --virtual-monitor 1280x720
    ' >"$home/log" 2>&1 || ! grep 'Browser seam test passed' "$home/log"; then
    tail -50 "$home/log"
    exit 1
fi
