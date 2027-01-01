#!/bin/bash
# Builds the signed installer and the files a release needs, in tools/out/release. Usage: release.sh <notes file>
# AURA_KEY is the signing key, by default ~/.tauri/aura.key. Without it, installed copies would refuse the update.
set -e; cd "$(dirname "$0")/.."; notes=$(realpath "$1"); key=${AURA_KEY:-$HOME/.tauri/aura.key}; [ -f "$key" ] || { echo "no signing key at $key"; exit 1; }
v=$(node -p "require('./package.json').version"); out=tools/out/release; rm -rf $out; mkdir -p $out
export TAURI_SIGNING_PRIVATE_KEY="$(cat "$key")" TAURI_SIGNING_PRIVATE_KEY_PASSWORD="$AURA_KEY_PASSWORD"
npx tauri build --config src-tauri/tauri.release.json 2>&1 | grep -v "^ *Compiling" | tail -n 8
f=AURA_${v}_x64-setup.exe; cp "src-tauri/target/release/bundle/nsis/$f" "src-tauri/target/release/bundle/nsis/$f.sig" $out/
node -e "
const fs=require('fs'), [v,f,notes,out]=process.argv.slice(1);
const signature=fs.readFileSync(out+'/'+f+'.sig','utf8'), said=Buffer.from(signature,'base64').toString();
if(!said.includes(v)) { console.error('the signature does not name version '+v+':\n'+said); process.exit(1); }
fs.writeFileSync(out+'/latest.json', JSON.stringify({version:v,notes:fs.readFileSync(notes,'utf8').trim(),pub_date:new Date().toISOString(),platforms:{'windows-x86_64':{url:'https://github.com/ShriyansJ/Aura/releases/download/v'+v+'/'+f,signature}}},null,2));
" "$v" "$f" "$notes" "$out"
(cd $out && sha256sum "$f"; ls -l)
