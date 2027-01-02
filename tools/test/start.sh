#!/bin/bash
# Starts the test build, a silent player and the stand-ins for Discord, Spotify and the release page on the invisible desktop.
cd "$(dirname "$0")/../.."; R=$(cygpath -w "$PWD")
# A new data folder would change the real wallpaper on first start, so set it up first.
python -c "
import sqlite3,os
d=os.path.join(os.environ['LOCALAPPDATA'],'app.aura.desktop.dev'); p=os.path.join(d,'aura.db')
if not os.path.exists(p):
    os.makedirs(d,exist_ok=True); c=sqlite3.connect(p); c.execute('CREATE TABLE settings(id INTEGER PRIMARY KEY CHECK(id=1), json TEXT NOT NULL)')
    c.execute('INSERT INTO settings VALUES(1,?)',('{\"wallpaper\":{\"engine\":\"windows\"},\"general\":{\"onboarded\":true}}',)); c.commit()"
curl -s -m 1 http://127.0.0.1:9390/ >/dev/null || (nohup node tools/test/discord-mock.mjs >/dev/null 2>&1 &)
curl -s -m 1 http://127.0.0.1:9397/ctl >/dev/null || (nohup node tools/test/web-mock.mjs >/dev/null 2>&1 &)
for i in $(seq 60); do [ -f tools/out/updates/setup.exe.sig ] && break; sleep 0.2; done
export AURA_SPOTIFY_URL=http://127.0.0.1:9397 AURA_UPDATE_URL=http://127.0.0.1:9397/latest.json AURA_UPDATE_KEY="$(cat tools/out/updates/test.key.pub)"
bash tools/test/clips.sh
hide() { powershell -NoProfile -ExecutionPolicy Bypass -File tools/test/hidden.ps1 -Command "$1"; }
[ -n "$AURA_VISIBLE" ] || export AURA_HANDS_OFF=1
mkdir -p tools/out/epic tools/out/files tools/out/temp tools/out/steam; export AURA_STEAM_ROOT="$R\\tools\\out\\steam"; export AURA_EPIC_ROOT="$R\\tools\\out\\epic"; export AURA_BACKDROP="$R\\tools\\out\\backdrop.jpg"; export AURA_TEMP_ROOT="$R\\tools\\out\\temp"; export AURA_LEFT_ROOT="$R\\tools\\out\\left"; export AURA_FILES_ROOT="$R\\tools\\out\\files"
export AURA_MEDIA_ONLY=player.exe AURA_NOTIFY_ONLY=Aura.Test. AURA_DISCORD_PIPE='\\.\pipe\aura-mock-' AURA_DISCORD_TOKEN_URL=http://127.0.0.1:9390/token
hide "\"$R\\src-tauri\\target\\debug\\aura.exe\"" &
P=$(cygpath -w /tmp)\\aura-player; rm -rf /tmp/aura-player; mkdir -p /tmp/aura-player
(nohup src-tauri/target/debug/examples/player.exe "$P" >/dev/null 2>&1 &)  # No window and no sound. Players on the hidden desktop are not seen by Windows.
wait
