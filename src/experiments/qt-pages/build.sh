#!/bin/bash
set -eu
root="$(cd "$(dirname "$0")/../../.." && pwd -P)"
src="$root/src/experiments/qt-pages"
work="$root/work/qt-pages"
mkdir -p "$work"
cd "$work"
mkdir -p preview/styles
rustc --edition=2024 --test "$src/motion.rs" -o model
./model
rustc --edition=2024 --crate-type lib --emit=obj -C opt-level=3 -C panic=abort -C relocation-model=pic "$src/motion.rs" -o motion.o
read -ra flags <<<"$(pkg-config --cflags Qt6Widgets gio-2.0)"
read -ra libs <<<"$(pkg-config --libs Qt6Widgets gio-2.0)"
"$(qmake6 -query QT_HOST_LIBEXECS)/moc" "${flags[@]}" -I"$src" -i "$src/motion.h" -o prefs.moc
"$(qmake6 -query QT_HOST_LIBEXECS)/moc" "${flags[@]}" -I"$src" "$src/style.cpp" -o style.moc
g++ -std=c++20 -fPIC -shared -DQT_NO_KEYWORDS -DQT_NO_DEBUG -Wall -Wextra -Werror -Wl,-z,defs,-z,relro,-z,now -fvisibility=hidden -O2 -I. -I"$src" "${flags[@]}" "$src/style.cpp" motion.o "${libs[@]}" -o preview/styles/temp.so
strip --strip-unneeded preview/styles/temp.so
mv preview/styles/temp.so preview/styles/libinputstyle.so
