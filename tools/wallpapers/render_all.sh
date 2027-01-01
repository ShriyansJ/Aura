#!/usr/bin/env bash
# Renders every bundled wallpaper at 2560x1440. Needs Blender 5 with an OptiX GPU.
set -e
cd "$(dirname "$0")/../.."
B="${BLENDER:-/c/Program Files (x86)/Steam/steamapps/common/Blender/blender.exe}"
O="$(cygpath -m "$PWD")/src-tauri/resources/wallpapers"
if [ $# -eq 0 ]; then set -- $(grep -A1 '^@scene' tools/wallpapers/scenes.py | grep def | sed 's/def //;s/().*//;s/_/-/g'); fi
half=$((($# + 1) / 2))
run() { "$B" -b --factory-startup -P tools/wallpapers/scenes.py -- "$O" 100 96 "$@" 2>&1 | grep -E "DONE|FAIL|Error:"; }
run "${@:1:half}" & 
[ $# -gt $half ] && run "${@:half+1}" &
wait
