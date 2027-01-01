!define AURA_INSTALLER_DIR "${__FILEDIR__}"

; Ask a running copy to close, so nothing is lost and its files are free.
!macro AURA_QUIT
  ${If} ${FileExists} "$INSTDIR\aura.exe"
    ExecWait '"$INSTDIR\aura.exe" --quit'
    Sleep 1200
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREINSTALL
  !include "${AURA_INSTALLER_DIR}\installer-running.nsh"
  !insertmacro AURA_QUIT
!macroend

; Puts Windows back as it was before the program is removed. Skipped when an update replaces the files.
!macro NSIS_HOOK_PREUNINSTALL
  !include "${AURA_INSTALLER_DIR}\installer-running.nsh"
  !insertmacro AURA_QUIT
  ${If} $UpdateMode <> 1
    ExecWait '"$INSTDIR\aura.exe" --restore-system'
  ${EndIf}
!macroend
