# Installs, runs and uninstalls the release build on a hidden desktop, and checks that Windows is put back.
# Refuses to run when AURA is already installed or has data, so it can never touch a real setup.
param([string]$Setup,[string]$To,[string]$SeedDb)
$ErrorActionPreference='Stop'
$data="$env:LOCALAPPDATA\app.aura.desktop"; $runKey='HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
if((Test-Path "$data\EBWebView") -or (Test-Path $To)){ 'AURA is already set up here. Stopping.'; exit 1 }
function Hid($c){ & powershell -NoProfile -ExecutionPolicy Bypass -File "$PSScriptRoot\hidden.ps1" -Command $c }
function Until($f,$s){ $t=(Get-Date).AddSeconds($s); while((Get-Date) -lt $t){ if(& $f){ return $true }; Start-Sleep -Milliseconds 300 }; $false }
function Entry(){ (Get-ItemProperty $runKey).PSObject.Properties | ? Name -eq 'AURA' | % Value }
$paper=(Get-ItemProperty 'HKCU:\Control Panel\Desktop').WallPaper
Hid "`"$Setup`" /S /D=$To" | Out-Null
"installed: " + (Until { Test-Path "$To\uninstall.exe" } 40) + ", wallpapers: " + @(Get-ChildItem "$To\wallpapers").Count
New-Item -ItemType Directory -Force $data | Out-Null; Copy-Item $SeedDb "$data\aura.db"
Set-ItemProperty $runKey AURA "`"$To\aura.exe`" --autostart"
Hid "`"$To\aura.exe`" --autostart" | Out-Null; Start-Sleep 4
& "$PSScriptRoot\cost.ps1" -Id app.aura.desktop -Seconds 10 -Label 'release build'
Hid "`"$To\uninstall.exe`" /S" | Out-Null
"uninstalled: " + (Until { -not (Test-Path "$To\aura.exe") } 40); Start-Sleep 3
"still running: " + [bool](Get-Process aura -EA SilentlyContinue)
"startup entry left: " + [bool](Entry)
"wallpaper unchanged: " + (Until { (Get-ItemProperty 'HKCU:\Control Panel\Desktop').WallPaper -eq $paper } 10)
"uninstall entry left: " + [bool](Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' | ? PSChildName -match '^AURA')
"shortcut left: " + [bool](Get-ChildItem "$env:APPDATA\Microsoft\Windows\Start Menu\Programs" -Recurse -Filter 'AURA*')
# The installer remembers its last folder. Forget the test one, or a real install would default to it.
if((Get-ItemProperty 'HKCU:\Software\aura\AURA' -EA SilentlyContinue).'(default)' -eq $To){ Remove-Item 'HKCU:\Software\aura' -Recurse }
