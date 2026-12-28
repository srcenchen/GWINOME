#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")/../../.."
mkdir -p work/qt-build
cd work/qt-build
qmake6 ../../src/experiments/qt/sonoma.pro
make -j2
ldd -r ../qt-preview/wayland-decoration-client/libsonoma.so | grep 'undefined symbol' && exit 1
exit 0
