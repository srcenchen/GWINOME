#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../.."
case "${1:-6}" in
    6) qmake=${QMAKE:-qmake6}; library=libsonoma.so ;;
    5) qmake=${QMAKE:-qmake}; library=libsonoma5.so ;;
    *) echo '用法：bash src/experiments/qt/build.sh [5|6]' >&2; exit 2 ;;
esac
major=${1:-6}
if [[ $("$qmake" -query QT_VERSION) != "$major".* ]]; then
    echo "请用 QMAKE 指定 Qt $major 的 qmake 路径。" >&2
    exit 1
fi
mkdir -p "work/qt-build-$major"
cd "work/qt-build-$major"
"$qmake" ../../src/experiments/qt/sonoma.pro
make -j2
plugin="../qt-preview/wayland-decoration-client/$library"
deps=$(LC_ALL=C ldd -r "$plugin" 2>&1) || { echo "$deps" >&2; exit 1; }
if grep -Eq 'undefined symbol|not found' <<<"$deps"; then
    echo "$deps" >&2
    exit 1
fi
echo "已构建 $(realpath "$plugin")"
