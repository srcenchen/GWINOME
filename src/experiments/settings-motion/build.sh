#!/usr/bin/env bash
# The current build includes both the continuous indicator and Settings home.
set -eu
exec bash "$(dirname "$0")/../settings-home/build.sh" "$@"
