# Runs a program on a private Windows desktop: nothing it opens can appear on screen or take focus.
param([string]$Command,[string]$Dir=(Get-Location).Path,[string]$Port='9333')
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class H {
 [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)] public struct SI { public int cb; public string r,desk,title; public int x,y,xs,ys,xc,yc,fill,flags; public short show,r2; public IntPtr r3,i,o,e; }
 [StructLayout(LayoutKind.Sequential)] public struct PI { public IntPtr p,t; public int pid,tid; }
 [DllImport("user32.dll",CharSet=CharSet.Unicode,SetLastError=true)] public static extern IntPtr CreateDesktop(string n,IntPtr d,IntPtr m,int f,uint a,IntPtr s);
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] public static extern bool CreateProcess(string a,string c,IntPtr p,IntPtr t,bool i,uint f,IntPtr e,string d,ref SI s,out PI o);
}
"@
$env:AURA_DEBUG_PORT=$Port
$d=[H]::CreateDesktop('aura-test',0,0,0,0x10000000,0)
$s=New-Object H+SI; $s.cb=[Runtime.InteropServices.Marshal]::SizeOf($s); $s.desk='aura-test'; $o=New-Object H+PI
# 0x4000: below normal priority, inherited by the browser processes.
if(-not [H]::CreateProcess([NullString]::Value,$Command,0,0,$false,0x4000,0,$Dir,[ref]$s,[ref]$o)){ "failed $([Runtime.InteropServices.Marshal]::GetLastWin32Error())"; exit 1 }
"pid $($o.pid)"
# The desktop lives as long as something holds it, which the program itself now does.
Start-Sleep 3
