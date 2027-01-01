param([string]$Id='app.aura.desktop.dev',[int]$Seconds=8)
$all=Get-CimInstance Win32_Process | ? { $_.Name -eq 'aura.exe' -or ($_.Name -eq 'msedgewebview2.exe' -and $_.CommandLine -match [regex]::Escape($Id)+'[\\"]') }
$a=@{}; Get-Process -Id $all.ProcessId | % { $a[$_.Id]=$_.TotalProcessorTime.TotalMilliseconds }
Start-Sleep $Seconds
($all | % { $q=Get-Process -Id $_.ProcessId -EA SilentlyContinue; if($q){ '{0} {1:n1}%' -f $(if($_.Name -eq 'aura.exe'){'app'}elseif($_.CommandLine -match '--type=(\S+)'){$Matches[1]}else{'browser'}),(($q.TotalProcessorTime.TotalMilliseconds-$a[$q.Id])/$Seconds/10) } }) -join ', '
