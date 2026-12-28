#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-only
set -euo pipefail
root=$(cd -- "$(dirname -- "$0")" && pwd -P)
if ! command -v python3 >/dev/null; then
    echo '请先安装 Python 3.10 或以上版本，详见 docs/INSTALL.md。' >&2
    exit 1
fi
exec python3 -B "$root/scripts/install.py" "$@"
