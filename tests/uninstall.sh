#!/bin/bash
set -euo pipefail
base=$(mktemp -d)
export XDG_DATA_HOME="$base/data" XDG_CONFIG_HOME="$base/config" XDG_CACHE_HOME="$base/cache"
script=scripts/desinstalar-aamd.command
bash -n "$script"
profile="$base/data/com.aamd.desktop"
mkdir -p "$profile/models" "$base/config/com.aamd.desktop" "$base/cache/com.aamd.desktop" "$base/outside"
touch "$base/outside/keep" "$profile/models/test.bin"
ln -s "$base/outside" "$profile/linked"
printf '3\n\n' | bash "$script"
test -f "$profile/models/test.bin"
printf '3\nEXCLUIR\n' | bash "$script"
test -f "$base/outside/keep"
test ! -e "$profile"
test ! -e "$base/config/com.aamd.desktop"
test ! -e "$base/cache/com.aamd.desktop"
ln -s "$base/outside" "$profile"
if printf '3\nEXCLUIR\n' | bash "$script"; then exit 1; fi
test -f "$base/outside/keep"
echo "OK: cancelamento, perfil temporário, link interno e raiz protegida"
