#!/bin/bash
# Retakes the README's pictures, unseen, then puts the test data back as it was. Needs the test build.
cd "$(dirname "$0")/.."; D="$LOCALAPPDATA/app.aura.desktop.dev"; K=$(mktemp -d); O=tools/out/showcase; rm -rf "$O"; mkdir -p "$O"
bash tools/test/stop.sh; sleep 1; cp "$D"/aura.db* "$K/" || exit 1
bash tools/test/start.sh >/dev/null; sleep 4
timeout 150 node tools/test/showcase.mjs "$O"; R=$?
bash tools/test/stop.sh; sleep 1; rm -f "$D"/aura.db*; cp "$K"/aura.db* "$D/"; rm -rf "$K"
[ $R = 0 ] && python tools/make_pictures.py "$O"
