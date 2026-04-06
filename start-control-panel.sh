#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

if command -v xdg-open >/dev/null 2>&1; then
  xdg-open "http://127.0.0.1:3030" >/dev/null 2>&1 &
fi

npm run app
