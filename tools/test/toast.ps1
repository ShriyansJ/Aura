# Sends a Windows notification from a made-up app, straight to the notification centre: no banner, no sound.
# -Clean removes the made-up apps and everything they sent.
param([string]$App='Aura.Test.WhatsApp',[string]$Name='WhatsApp Test',[string]$Title='Test sender',[string]$Body='Hello from a test',[string]$Tag='t1',[switch]$Remove,[switch]$Clean)
$reg='HKCU:\Software\Classes\AppUserModelId'
$null=[Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime]
$null=[Windows.Data.Xml.Dom.XmlDocument,Windows.Data.Xml.Dom.XmlDocument,ContentType=WindowsRuntime]
if($Clean){ Get-ChildItem $reg -EA 0 | Where-Object PSChildName -like 'Aura.Test.*' | ForEach-Object { try{[Windows.UI.Notifications.ToastNotificationManager]::History.Clear($_.PSChildName)}catch{}; Remove-Item $_.PSPath -Recurse -Force; Remove-Item "HKCU:\Software\Microsoft\Windows\CurrentVersion\Notifications\Settings\$($_.PSChildName)" -Recurse -Force -EA 0 }; exit 0 }
if($Remove){ [Windows.UI.Notifications.ToastNotificationManager]::History.Remove($Tag,'g',$App); exit 0 }
if(-not (Test-Path "$reg\$App")){ $null=New-Item "$reg\$App" -Force; Set-ItemProperty "$reg\$App" DisplayName $Name }
$x=New-Object Windows.Data.Xml.Dom.XmlDocument
$e={param($t)[Security.SecurityElement]::Escape($t)}
$x.LoadXml("<toast><visual><binding template='ToastGeneric'><text>$(& $e $Title)</text><text>$(& $e $Body)</text></binding></visual><audio silent='true'/></toast>")
$t=New-Object Windows.UI.Notifications.ToastNotification $x
$t.Tag=$Tag; $t.Group='g'; $t.SuppressPopup=$true
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($App).Show($t)
