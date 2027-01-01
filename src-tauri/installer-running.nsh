; Replaces Tauri's check, which asks the Restart Manager who has aura.exe open and gives up if that cannot be
; closed. Antivirus programs keep new programs open (McAfee does), so installing over a copy and uninstalling
; would both stop without a word. What matters is only whether AURA itself is running.
!macroundef CheckIfAppIsRunning
!macro CheckIfAppIsRunning executablePath productName
  nsis_tauri_utils::FindProcessCurrentUser "aura.exe"
  Pop $R0
  ${If} $R0 = 0
    nsis_tauri_utils::KillProcessCurrentUser "aura.exe"
    Pop $R0
    Sleep 800
  ${EndIf}
!macroend
