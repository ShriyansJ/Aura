# Another program's window for live8: starts maximised, becomes an ordinary size after 6 seconds, and closes after 12.
Add-Type -AssemblyName System.Windows.Forms
$f = New-Object Windows.Forms.Form -Property @{ Text = 'Another program'; Width = 700; Height = 500 }
$f.Add_Shown({ $f.Activate(); $f.WindowState = 'Maximized' })
$t = New-Object Windows.Forms.Timer -Property @{ Interval = 6000 }
$t.Add_Tick({ if ($f.WindowState -eq 'Maximized') { $f.WindowState = 'Normal' } else { $f.Close() } }); $t.Start()
[Windows.Forms.Application]::Run($f)
