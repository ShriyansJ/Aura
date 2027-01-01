# Plays a clip behind the real desktop icons for a few seconds and reports where its window sits. Takes no pictures.
param([string]$Exe, [string]$Clip, [int]$Seconds = 5)
if (Get-Process -Name 'FortniteClient-Win64-Shipping' -ErrorAction SilentlyContinue) { 'a game is running'; exit 1 }
Add-Type -TypeDefinition @'
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class B {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindow(string c, string t);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint c);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(P p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint f);
  [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr h);
  [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr h, IntPtr d);
  [DllImport("gdi32.dll")] static extern uint GetPixel(IntPtr d, int x, int y);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint id);
  /// AURA's own layers are see-through, so the desktop shows there too.
  public static HashSet<int> Aura = new HashSet<int>();
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr dc, uint f);
  /// The desktop drawn into memory, even while windows cover it. One colour for every 8th pixel.
  public static int[] Print(IntPtr p) { R r; GetWindowRect(p, out r); int w = r.r - r.l, h = r.b - r.t; using (var b = new System.Drawing.Bitmap(w, h)) { using (var g = System.Drawing.Graphics.FromImage(b)) { var d = g.GetHdc(); PrintWindow(p, d, 2); g.ReleaseHdc(d); } var o = new List<int>(); for (int y = 4; y < h; y += 8) for (int x = 4; x < w; x += 8) o.Add(b.GetPixel(x, y).ToArgb() & 0xffffff); return o.ToArray(); } }
  public static string Diff(int[] a, int[] b) { int n = 0, k = 0; for (int i = 0; i < a.Length; i++) { if (a[i] != b[i]) n++; if (b[i] == 0) k++; } return (n * 100 / a.Length) + " % differs, " + (k * 100 / a.Length) + " % black"; }
  public struct R { public int l,t,r,b; } public struct P { public int x,y; }
  static string Name(IntPtr h) { var s = new StringBuilder(64); GetClassName(h, s, 64); return s.ToString(); }
  public static List<string> Kids(IntPtr p) { var o = new List<string>(); for (var h = GetWindow(p, 5); h != IntPtr.Zero; h = GetWindow(h, 2)) { R r; GetWindowRect(h, out r); o.Add(Name(h) + " visible=" + IsWindowVisible(h) + " " + r.l + "," + r.t + " " + (r.r-r.l) + "x" + (r.b-r.t)); } return o; }
  public static bool Modern(IntPtr p) { return (GetWindowLong(p, -20) & 0x200000) != 0; }
  // Points where the desktop itself is in front, whose colour is then followed.
  public static List<P> Open(IntPtr progman) { var o = new List<P>(); for (int y = 90; y < 1000; y += 45) for (int x = 40; x < 1900; x += 60) { var p = new P { x = x, y = y }; var top = GetAncestor(WindowFromPoint(p), 2); uint id; GetWindowThreadProcessId(top, out id); if (top == progman || Aura.Contains((int)id)) o.Add(p); } return o; }
  public static uint[] Look(List<P> a) { var d = GetDC(IntPtr.Zero); var o = new uint[a.Count]; for (int i = 0; i < a.Count; i++) o[i] = GetPixel(d, a[i].x, a[i].y); ReleaseDC(IntPtr.Zero, d); return o; }
}
'@ -ReferencedAssemblies System.Drawing
[void][B]::SetProcessDPIAware(); $pm = [B]::FindWindow('Progman', [NullString]::Value)
"modern layout: $([B]::Modern($pm))"
Get-Process aura, msedgewebview2 -ErrorAction SilentlyContinue | ForEach-Object { [void][B]::Aura.Add($_.Id) }
$open = [B]::Open($pm); "open desktop points: $($open.Count)"
function Changes { $a = [B]::Look($open); Start-Sleep -Milliseconds 700; $b = [B]::Look($open); $n = 0; for ($i = 0; $i -lt $a.Count; $i++) { if ($a[$i] -ne $b[$i]) { $n++ } }; $n }
"changing before: $(Changes)"
$still = [B]::Print($pm); "drawn desktop before: $([B]::Diff($still, [B]::Print($pm)))"
$spec = (@{ file = $Clip; x = 0; y = 0; w = 1920; h = 1080; part = @(0, 0, 1, 1) } | ConvertTo-Json -Compress).Replace('"', '\"')
$i = New-Object Diagnostics.ProcessStartInfo $Exe, "--video-wallpaper `"$spec`""; $i.UseShellExecute = $false; $i.RedirectStandardInput = $true; $i.RedirectStandardOutput = $true; $i.CreateNoWindow = $true
$p = [Diagnostics.Process]::Start($i); Start-Sleep -Milliseconds 1500
'children of the desktop, front to back:'; [B]::Kids($pm) | ForEach-Object { "  $_" }
"changing during: $(Changes)"
$one = [B]::Print($pm); Start-Sleep -Milliseconds 500; $two = [B]::Print($pm); "against before: $([B]::Diff($still, $one))"; "half a second apart: $([B]::Diff($one, $two))"
$t0 = $p.TotalProcessorTime.TotalMilliseconds; Start-Sleep -Seconds ($Seconds - 3); $p.Refresh(); "processor: $([math]::Round(($p.TotalProcessorTime.TotalMilliseconds - $t0) / (($Seconds - 3) * 10), 1)) % of one core, memory $([math]::Round($p.PrivateMemorySize64 / 1MB)) MB"
$p.StandardInput.WriteLine('pause'); Start-Sleep -Milliseconds 300; "changing while paused: $(Changes)"
$p.StandardInput.Close(); [void]$p.WaitForExit(3000); "ended: $($p.HasExited)"; $p.StandardOutput.ReadToEnd().Split("`n") | Where-Object { $_ -match 'problem|ready' }
Start-Sleep -Milliseconds 300; "after: $([B]::Diff($still, [B]::Print($pm)))"; 'left behind: ' + (@([B]::Kids($pm) | Where-Object { $_ -match 'Aura' }).Count)
