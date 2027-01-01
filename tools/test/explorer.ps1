# Simulates an Explorer restart: the desktop windows die with their owner, then Explorer announces a new taskbar.
& "$PSScriptRoot\win.ps1" | Out-Null
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class X { [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern uint RegisterWindowMessage(string s); [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern IntPtr FindWindow(string c,string t); [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h,uint m,IntPtr w,IntPtr l); }
"@
foreach($t in 'AURA desktop','AURA fx'){ [void][X]::PostMessage([X]::FindWindow([NullString]::Value,$t),0x10,0,0) }
Start-Sleep -Milliseconds 800
"closed: " + ((& "$PSScriptRoot\win.ps1").Title -join ', ')
[void][X]::PostMessage([X]::FindWindow('AuraShellListener',[NullString]::Value),[X]::RegisterWindowMessage('TaskbarCreated'),0,0)
Start-Sleep 4
$w=& "$PSScriptRoot\win.ps1"; "back:   " + ($w.Title -join ', '); "owner of desktop: " + ($w | ? Title -eq 'AURA desktop').Owner
