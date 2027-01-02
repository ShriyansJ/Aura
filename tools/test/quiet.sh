#!/bin/bash
# Builds and runs every check that can run unseen: low priority, on an invisible desktop, wallpaper untouched.
# Usage: quiet.sh <empty directory for pictures>
cd "$(dirname "$0")/../.."; unset AURA_VISIBLE; OUT=$1; mkdir -p "$OUT/b" "$OUT/n"
bash tools/test/stop.sh
(cd src-tauri && nice -n 15 cargo test 2>&1 | grep -E "test result|^error|panicked|warning: unused") 
(npx tsc --noEmit && echo "types ok") & (npx vitest run 2>&1 | grep -E "Tests|FAIL") & wait
(cd src-tauri && nice -n 15 cargo build --example player 2>&1 | grep -E "^error|-->")
nice -n 15 npx tauri build --debug --no-bundle --config src-tauri/tauri.dev.json 2>&1 | grep -E "^(error|warning)|-->|Finished"
bash tools/test/start.sh; sleep 3
node tools/test/dock.mjs | grep -v "^ok"; node tools/test/live.mjs "$OUT/b" | grep -v "^ok"; node tools/test/live2.mjs "$OUT/n" | grep -v "^ok"
node tools/test/live3.mjs "$OUT/n" | grep -v "^ok"
node tools/test/live4.mjs "$OUT/n" | grep -v "^ok"
node tools/test/live5.mjs "$OUT/n" | grep -v "^ok"
node tools/test/live6.mjs "$OUT/n" | grep -v "^ok"
node tools/test/live7.mjs "$OUT/n" | grep -v "^ok"
node tools/test/live8.mjs "$OUT/n" | grep -v "^ok"
node tools/test/live9.mjs "$OUT/n" | grep -v "^ok"
node tools/test/live10.mjs "$OUT/n" | grep -v "^ok"
node tools/test/live11.mjs "$OUT/n" | grep -v "^ok"
node tools/test/live12.mjs "$OUT/n" | grep -v "^ok"
node tools/test/live13.mjs "$OUT/n" | grep -v "^ok"
node tools/test/live14.mjs "$OUT/n" | grep -v "^ok"
node tools/test/live15.mjs "$OUT/n" | grep -v "^ok"
node tools/test/hover.mjs | grep -v "^ok"
bash tools/test/stop.sh
