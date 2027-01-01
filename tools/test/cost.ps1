# Processor and memory use of the app and its WebView2 processes over a period.
param([string]$Id='app.aura.desktop.dev',[int]$Seconds=20,[string]$Label='idle')
function Ids { @((Get-Process aura -EA SilentlyContinue | ? { ($_.Path -like '*\target\debug\*') -eq ($Id -like '*.dev') }).Id) + @(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | ? { $_.CommandLine -match [regex]::Escape($Id)+'[\\"]' } | % ProcessId) }
$ids=Ids; $a=@{}; Get-Process -Id $ids | % { $a[$_.Id]=$_.TotalProcessorTime.TotalMilliseconds }
Start-Sleep $Seconds
$p=Get-Process -Id $ids -EA SilentlyContinue
$cpu=($p | % { $_.TotalProcessorTime.TotalMilliseconds - $a[$_.Id] } | Measure-Object -Sum).Sum
$mem=($p | Measure-Object PrivateMemorySize64 -Sum).Sum/1MB; $ws=0
foreach($q in $p){ $c=(Get-CimInstance Win32_PerfFormattedData_PerfProc_Process -Filter "IDProcess=$($q.Id)").WorkingSetPrivate; $ws+=$c/1MB }
'{0}: {1:n2}% of one core, {2:n2}% of the PC, {3:n0} MB in use (private working set), {4} processes' -f $Label,($cpu/$Seconds/10),($cpu/$Seconds/10/[Environment]::ProcessorCount),$ws,$p.Count
