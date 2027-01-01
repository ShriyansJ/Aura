# Checks the parts only Windows can answer. Opens its own small window, minimises everything once for a moment.
param([string]$Out)
$ErrorActionPreference='Stop'
& "$PSScriptRoot\win.ps1" | Out-Null
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class N { [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern uint RegisterWindowMessage(string s); [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern IntPtr FindWindow(string c,string t); [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h,uint m,IntPtr w,IntPtr l); [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h); }
"@ -ErrorAction SilentlyContinue
$script:bad=0
function Check($n,$ok,$x=''){ if(-not $ok){$script:bad++}; "{0} {1} {2}" -f $(if($ok){'ok  '}else{'FAIL'}),$n,$x }
function Js($s,$e){ (& node "$PSScriptRoot\q.mjs" $s $e) -join "`n" }
function Wait($ms){ $t=[Environment]::TickCount+$ms; while([Environment]::TickCount -lt $t){ [Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 20 } }
function Call($c,$a='{}'){ Js desktop "window.__TAURI_INTERNALS__.invoke('$c',$a)" }

# Show desktop, then look at what is under the pointer at known places.
$sh=New-Object -ComObject Shell.Application
$sh.ToggleDesktop(); Wait 1100
$rows=& "$PSScriptRoot\win.ps1"
$hits=@{ empty=[W]::Hit(960,420); widget=[W]::Hit(100,440); dock=[W]::Hit(960,990); notch=[W]::Hit(960,1); beside=[W]::Hit(300,990) }
$sh.ToggleDesktop(); Wait 900
$z=@{}; $rows | % { $z[$_.Title]=$_.Z }
Check 'widgets survive Show desktop, above the wallpaper' ($z['AURA desktop'] -lt $z['Program Manager'] -and $z['AURA desktop'] -gt 0)
Check 'empty desktop is the real desktop' ($hits.empty -match 'Progman|WorkerW') $hits.empty
Check 'widget takes clicks' ($hits.widget -match 'AURA desktop') $hits.widget
Check 'dock takes clicks' ($hits.dock -match 'AURA dock') $hits.dock
Check 'notch edge takes the pointer' ($hits.notch -match 'AURA notch') $hits.notch
Check 'beside the dock is the real desktop' ($hits.beside -match 'Progman|WorkerW') $hits.beside

# A window of ours that the dock should list, then activate.
$f=New-Object Windows.Forms.Form; $f.Text='AURA test window'; $f.StartPosition='Manual'; $f.Left=700; $f.Top=300; $f.Width=420; $f.Height=220; $f.Show(); $f.Activate(); Wait 900
$list=Call 'dock_running'
Check 'dock sees a new window' ($list -match 'AURA test window')
$front=[N]::GetForegroundWindow()
& node "$PSScriptRoot\tap.mjs"; Wait 300
Check 'clicking the dock does not take focus' ([N]::GetForegroundWindow() -eq $front)
$f.WindowState='Minimized'; Wait 500
Call 'window_activate' "{hwnd:$($f.Handle.ToInt64())}" | Out-Null; Wait 600
Check 'dock restores and focuses a window' ((-not [N]::IsIconic($f.Handle)) -and [N]::GetForegroundWindow() -eq $f.Handle)

# Fullscreen counts as a game.
$f.FormBorderStyle='None'; $f.Bounds=New-Object Drawing.Rectangle 0,0,1920,1080; $f.BackColor='Black'; $f.Activate(); Wait 1100
$st=Call 'shell_state'; $g=& "$PSScriptRoot\win.ps1"
Check 'fullscreen detected' ($st -notmatch '"fullscreen": null') 
Check 'dock steps aside in games' ([W]::Hit(960,990) -match 'AURA test window') ([W]::Hit(960,990))
Check 'notch lets clicks through in games' ([W]::Hit(960,2) -match 'AURA test window') ([W]::Hit(960,2))
$f.Close(); Wait 1000
Check 'back to normal after the game' ((Call 'shell_state') -match '"fullscreen": null' -and [W]::Hit(960,990) -match 'AURA dock')
Check 'notch is back after the game' ([W]::Hit(960,2) -match 'AURA notch') ([W]::Hit(960,2))

# Windows settings: change, then confirm the original returns.
$auto={ (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\StuckRects3').Settings[8] }
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class B { [StructLayout(LayoutKind.Sequential)] public struct D { public int cb; public IntPtr h; public uint m,e; public int l,t,r,b; public IntPtr p; } [DllImport("shell32.dll")] public static extern IntPtr SHAppBarMessage(uint m, ref D d); public static long State(){ var d=new D(); d.cb=Marshal.SizeOf(d); return SHAppBarMessage(4,ref d).ToInt64(); } }
"@ -ErrorAction SilentlyContinue
$before=[B]::State()
Call 'settings_patch' '{patch:{general:{autoHideTaskbar:true,launchAtStartup:true}}}' | Out-Null; Wait 1200
$run=(Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run')
Check 'taskbar auto-hide turns on' (([B]::State() -band 1) -eq 1)
Check 'startup entry added' ([bool]($run.PSObject.Properties | ? { $_.Value -match 'aura\.exe' }))
Call 'settings_patch' '{patch:{general:{autoHideTaskbar:false,launchAtStartup:false}}}' | Out-Null; Wait 1200
$run=(Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run')
Check 'taskbar returns to its original state' ([B]::State() -eq $before) "$before"
Check 'startup entry removed' (-not ($run.PSObject.Properties | ? { $_.Value -match 'aura\.exe' }))

# Media: a silent track from a real Windows player session.
$null=[Windows.Media.Playback.MediaPlayer,Windows.Media,ContentType=WindowsRuntime]; $null=[Windows.Media.Core.MediaSource,Windows.Media,ContentType=WindowsRuntime]
if($Out){
  & ffmpeg -v error -y -f lavfi -i anullsrc=r=44100:cl=stereo -t 40 "$Out\silent.mp3"
  $pl=New-Object Windows.Media.Playback.MediaPlayer
  $it=New-Object Windows.Media.Playback.MediaPlaybackItem ([Windows.Media.Core.MediaSource]::CreateFromUri([Uri]"$Out\silent.mp3"))
  $dp=$it.GetDisplayProperties(); $dp.Type=[Windows.Media.MediaPlaybackType]::Music; $dp.MusicProperties.Title='Silent test'; $dp.MusicProperties.Artist='AURA checks'; $it.ApplyDisplayProperties($dp)
  $pl.Source=$it; $pl.Play(); Wait 1800
  $m=Call 'media_now'
  Check 'now playing is read from Windows' ($m -match 'Silent test' -and $m -match '"playing": true') 
  Check 'widget shows the track' ((Js desktop 'document.body.innerText') -match 'Silent test')
  & node -e "import('file:///$($PSScriptRoot -replace '\\','/')/cdp.mjs').then(async({surfaces})=>{const s=await surfaces();await s.notch.mouse('mouseMoved',480,2);await new Promise(r=>setTimeout(r,900));await s.notch.shot(process.argv[1]+'/notch-music.png');await s.desktop.shot(process.argv[1]+'/desktop-music.png');await s.notch.mouse('mouseMoved',5,190);process.exit(0)})" $Out
  Call 'media_control' "{action:'toggle'}" | Out-Null; Wait 900
  Check 'pause reaches the player' ($pl.PlaybackSession.PlaybackState -eq 'Paused') $pl.PlaybackSession.PlaybackState
  $pl.Dispose()
}
"$script:bad failed"
