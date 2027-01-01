#!/bin/bash
# Stops the dev app, rebuilds it and starts it again with the debug port open.
cd "$(dirname "$0")/../.."
bash tools/test/stop.sh; sleep 1
npx tsc --noEmit || exit 1
npx tauri build --debug --no-bundle --config src-tauri/tauri.dev.json 2>&1 | grep -E "^(error|warning)|-->|Finished|rror:" 
[ "$1" = nostart ] || { AURA_DEBUG_PORT=9333 ./src-tauri/target/debug/aura.exe >/dev/null 2>&1 & sleep 6; }
