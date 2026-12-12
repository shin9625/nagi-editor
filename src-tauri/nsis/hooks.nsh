!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr HKCU "Software\Classes\*\shell\NagiEditor" "" "Open with Nagi Editor"
  WriteRegStr HKCU "Software\Classes\*\shell\NagiEditor" "Icon" "$INSTDIR\nagi-editor.exe,0"
  WriteRegStr HKCU "Software\Classes\*\shell\NagiEditor\command" "" '"$INSTDIR\nagi-editor.exe" "%1"'
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  DeleteRegKey HKCU "Software\Classes\*\shell\NagiEditor"
!macroend
