#!/bin/bash
# Stops the test build, its player and the Discord stand-in. An installed AURA has the same file name and must be left
# running, so programs are picked by their path in this project.
powershell -NoProfile -Command "\$root='$(cygpath -w "$(cd "$(dirname "$0")/../.." && pwd)")\\src-tauri\\target\\debug\\'
Get-CimInstance Win32_Process -Filter \"Name='aura.exe' or Name='player.exe' or Name='node.exe'\" | Where-Object { (\$_.ExecutablePath -and \$_.ExecutablePath.StartsWith(\$root,'OrdinalIgnoreCase')) -or (\$_.Name -eq 'node.exe' -and \$_.CommandLine -match 'discord-mock\.mjs') } | ForEach-Object { Stop-Process -Id \$_.ProcessId -Force -ErrorAction SilentlyContinue }"
