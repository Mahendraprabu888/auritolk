; AuriTolk Windows NSIS Uninstaller Zero-Leftover Hook
; Prompts the user to cleanly delete %APPDATA%\com.auritolk.app (models & encrypted vault)
!macro NSIS_HOOK_POSTUNINSTALL
  MessageBox MB_YESNO|MB_ICONQUESTION \
    "Also cleanly remove all AuriTolk offline AI models and encrypted meeting vault data ($APPDATA\com.auritolk.app)?" \
    IDNO skip_auritolk_vault_purge
    RMDir /r "$APPDATA\com.auritolk.app"
    RMDir /r "$LOCALAPPDATA\com.auritolk.app"
  skip_auritolk_vault_purge:
!macroend
