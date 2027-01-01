# Lists AURA's windows with their real z-order, styles and region, straight from Windows.
param([string]$Process = 'aura')
Add-Type @"
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class W {
  public delegate bool P(IntPtr h, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] public struct R { public int L,T,Rt,B; }
  [StructLayout(LayoutKind.Sequential)] public struct Pt { public int X,Y; }
  [DllImport("user32.dll")] public static extern bool EnumWindows(P p, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll")] public static extern int GetWindowRgnBox(IntPtr h, out R r);
  [DllImport("user32.dll", EntryPoint="GetWindowLongPtrW")] public static extern IntPtr GetLong(IntPtr h, int i);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint c);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(Pt p);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint f);
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr c);
  public static string Text(IntPtr h){ var s=new StringBuilder(200); GetWindowText(h,s,200); return s.ToString(); }
  public static string Class(IntPtr h){ var s=new StringBuilder(200); GetClassName(h,s,200); return s.ToString(); }
  public static List<IntPtr> All(){ var l=new List<IntPtr>(); EnumWindows((h,x)=>{l.Add(h);return true;},IntPtr.Zero); return l; }
  public static string Hit(int x,int y){ var h=GetAncestor(WindowFromPoint(new Pt{X=x,Y=y}),2); return Text(h)+" ["+Class(h)+"]"; }
}
"@ -ErrorAction SilentlyContinue
[void][W]::SetProcessDpiAwarenessContext([IntPtr](-4))
$ids = (Get-Process $Process -ErrorAction SilentlyContinue).Id
$z = 0
foreach ($h in [W]::All()) {
  $z++; $p = 0; [void][W]::GetWindowThreadProcessId($h, [ref]$p)
  $c = [W]::Class($h)
  if (($ids -contains $p -and [W]::IsWindowVisible($h)) -or $c -eq 'Progman') {
    $r = New-Object W+R; $g = New-Object W+R; [void][W]::GetWindowRect($h, [ref]$r); $k = [W]::GetWindowRgnBox($h, [ref]$g)
    $ex = [W]::GetLong($h, -20).ToInt64()
    [pscustomobject]@{ Z=$z; Title=[W]::Text($h); Class=$c; Rect="$($r.L),$($r.T) $($r.Rt-$r.L)x$($r.B-$r.T)"; Region=$(if($k -eq 0){'none'}else{"$($g.L),$($g.T)-$($g.Rt),$($g.B) k$k"}); Top=[bool]($ex -band 8); NoAct=[bool]($ex -band 0x8000000); Through=[bool]($ex -band 0x20); Owner=[W]::Class([W]::GetWindow($h,4)) }
  }
}
