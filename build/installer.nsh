; Agent Nexus custom NSIS hooks
; Default install location: D:\Program Files\Agent Nexus (when D: exists and no prior custom install exists)
; Always preserves user data in D:\AgentNexus and D:\Codex_skills on upgrade and uninstall.

!macro preInit
  ${If} $INSTDIR == ""
    IfFileExists "D:\*.*" 0 +6
      SetRegView 64
      ReadRegStr $0 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
      ${If} $0 == ""
        WriteRegExpandStr HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation "D:\Program Files\Agent Nexus"
      ${EndIf}
      ReadRegStr $1 HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation
      ${If} $1 == ""
        WriteRegExpandStr HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation "D:\Program Files\Agent Nexus"
      ${EndIf}
  ${EndIf}
!macroend

!macro customUnInstall
  ; Strictly remove only installed app files and shortcuts handled by electron-builder.
  ; NEVER delete D:\AgentNexus (data, workspace, output, logs, backups, releases, source) or D:\Codex_skills.
!macroend
