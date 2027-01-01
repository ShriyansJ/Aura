# Pictures AURA's own windows the way Windows paints them, frames included, which the pages' screenshots leave out.
# Run it on the hidden desktop: hidden.ps1 -Command "powershell -File tools\test\frame.ps1 <folder>".
param([string]$Out)
& "$PSScriptRoot\win.ps1" | Out-Null
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class F { [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint f); }
"@
$root=[IO.Path]::GetFullPath("$PSScriptRoot\..\..\src-tauri\target\debug\")
$ids=(Get-Process aura | Where-Object { $_.Path -like "$root*" }).Id
$lines=foreach($h in [W]::All()){
  $p=0; [void][W]::GetWindowThreadProcessId($h,[ref]$p); $t=[W]::Text($h)
  if($ids -notcontains $p -or $t -notmatch '^AURA (dock|notch|companion|toasts|notifications|desktop|fx)$'){ continue }
  $style=[W]::GetLong($h,-16).ToInt64()
  "{0} {1} {2:x}" -f $(if($style -band 0x00C00000){'FRAME'}else{'bare'}),$t,$style
  if($t -eq 'AURA dock'){
    $r=New-Object W+R; [void][W]::GetWindowRect($h,[ref]$r); $b=New-Object Drawing.Bitmap ($r.Rt-$r.L),($r.B-$r.T); $g=[Drawing.Graphics]::FromImage($b); $dc=$g.GetHdc()
    [void][F]::PrintWindow($h,$dc,0); $g.ReleaseHdc($dc); $b.Save("$Out\frame-dock.png")
  }
}
$lines | Out-File "$Out\frame.txt" -Encoding utf8
