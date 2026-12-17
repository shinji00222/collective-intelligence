Unicode true
!include "MUI2.nsh"
!include "x64.nsh"
!include "FileFunc.nsh"

Name "群体智能"
OutFile "${OUTPUT}"
InstallDir "$LOCALAPPDATA\Programs\CollectiveIntelligence"
InstallDirRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\CollectiveIntelligence" "InstallLocation"
RequestExecutionLevel user
SetCompressor zlib
CRCCheck on
VIProductVersion "${FILEVERSION}"
VIAddVersionKey "LegalCopyright" "Copyright (c) 2026 shinji00222"
VIAddVersionKey "ProductName" "Collective Intelligence"
VIAddVersionKey "FileDescription" "Collective Intelligence Setup"
VIAddVersionKey "FileVersion" "${VERSION}"
!define MUI_ICON "collective-intelligence.ico"
!define MUI_UNICON "collective-intelligence.ico"
!define MUI_UNCONFIRMPAGE_TEXT_TOP "卸载仅会移除“群体智能”应用程序文件，您的角色人设、记忆、聊天记录与模型配置数据将被保留。"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

Var IsIsolated
Var SimulateUpgradeFail
Var HasUpgradeBackup

Function CheckFileUnlocked
  Exch $0
  Push $1
  IfFileExists "$0" 0 done
    ClearErrors
    FileOpen $1 "$0" a
    IfErrors locked
    FileClose $1
    Goto done
  locked:
    SetErrors
  done:
    Pop $1
    Pop $0
FunctionEnd

Function un.CheckFileUnlocked
  Exch $0
  Push $1
  IfFileExists "$0" 0 done
    ClearErrors
    FileOpen $1 "$0" a
    IfErrors locked
    FileClose $1
    Goto done
  locked:
    SetErrors
  done:
    Pop $1
    Pop $0
FunctionEnd

Function EnsureNotRunning
  retry:
    Push "$INSTDIR\CollectiveIntelligence.exe"
    Call CheckFileUnlocked
    IfErrors running
    Push "$INSTDIR\application\node.exe"
    Call CheckFileUnlocked
    IfErrors running
    Return
  running:
    IfSilent 0 prompt
      SetErrorLevel 5
      Abort
    prompt:
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "检测到“群体智能”正在运行，请先关闭应用窗口后点击“重试”。" IDRETRY retry
      SetErrorLevel 5
      Abort
FunctionEnd

Function un.EnsureNotRunning
  retry:
    Push "$INSTDIR\CollectiveIntelligence.exe"
    Call un.CheckFileUnlocked
    IfErrors running
    Push "$INSTDIR\application\node.exe"
    Call un.CheckFileUnlocked
    IfErrors running
    Return
  running:
    IfSilent 0 prompt
      SetErrorLevel 5
      Abort
    prompt:
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "检测到“群体智能”正在运行，请先关闭应用窗口后再继续卸载。" IDRETRY retry
      SetErrorLevel 5
      Abort
FunctionEnd

Function .onInit
  StrCpy $IsIsolated "0"
  StrCpy $SimulateUpgradeFail "0"
  StrCpy $HasUpgradeBackup "0"
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/ISOLATED" $R1
  IfErrors +2 0
    StrCpy $IsIsolated "1"
  ClearErrors
  ${GetOptions} $R0 "/SIMULATE_UPGRADE_FAIL" $R1
  IfErrors +2 0
    StrCpy $SimulateUpgradeFail "1"

  ${IfNot} ${RunningX64}
    IfSilent +2 0
      MessageBox MB_OK|MB_ICONSTOP "此安装包需要 64 位 Windows。"
    SetErrorLevel 2
    Abort
  ${EndIf}
FunctionEnd

Function BackupExistingInstall
  StrCpy $HasUpgradeBackup "0"
  IfFileExists "$INSTDIR\CollectiveIntelligence.exe" do_backup 0
  IfFileExists "$INSTDIR\application\*.*" do_backup done_backup

  do_backup:
    RMDir /r "$INSTDIR\.upgrade-backup"
    CreateDirectory "$INSTDIR\.upgrade-backup"
    ClearErrors
    IfFileExists "$INSTDIR\application\*.*" 0 +2
      Rename "$INSTDIR\application" "$INSTDIR\.upgrade-backup\application"
    IfFileExists "$INSTDIR\CollectiveIntelligence.exe" 0 +2
      Rename "$INSTDIR\CollectiveIntelligence.exe" "$INSTDIR\.upgrade-backup\CollectiveIntelligence.exe"
    IfFileExists "$INSTDIR\CollectiveIntelligence.exe.config" 0 +2
      Rename "$INSTDIR\CollectiveIntelligence.exe.config" "$INSTDIR\.upgrade-backup\CollectiveIntelligence.exe.config"
    IfFileExists "$INSTDIR\Microsoft.Web.WebView2.Core.dll" 0 +2
      Rename "$INSTDIR\Microsoft.Web.WebView2.Core.dll" "$INSTDIR\.upgrade-backup\Microsoft.Web.WebView2.Core.dll"
    IfFileExists "$INSTDIR\Microsoft.Web.WebView2.WinForms.dll" 0 +2
      Rename "$INSTDIR\Microsoft.Web.WebView2.WinForms.dll" "$INSTDIR\.upgrade-backup\Microsoft.Web.WebView2.WinForms.dll"
    IfFileExists "$INSTDIR\WebView2Loader.dll" 0 +2
      Rename "$INSTDIR\WebView2Loader.dll" "$INSTDIR\.upgrade-backup\WebView2Loader.dll"
    IfFileExists "$INSTDIR\component-manifest.json" 0 +2
      Rename "$INSTDIR\component-manifest.json" "$INSTDIR\.upgrade-backup\component-manifest.json"
    StrCpy $HasUpgradeBackup "1"
  done_backup:
FunctionEnd

Function RollbackUpgrade
  StrCmp $HasUpgradeBackup "1" 0 done_rollback
    RMDir /r "$INSTDIR\application"
    Delete "$INSTDIR\CollectiveIntelligence.exe"
    Delete "$INSTDIR\CollectiveIntelligence.exe.config"
    Delete "$INSTDIR\Microsoft.Web.WebView2.Core.dll"
    Delete "$INSTDIR\Microsoft.Web.WebView2.WinForms.dll"
    Delete "$INSTDIR\WebView2Loader.dll"
    Delete "$INSTDIR\component-manifest.json"

    IfFileExists "$INSTDIR\.upgrade-backup\application\*.*" 0 +2
      Rename "$INSTDIR\.upgrade-backup\application" "$INSTDIR\application"
    IfFileExists "$INSTDIR\.upgrade-backup\CollectiveIntelligence.exe" 0 +2
      Rename "$INSTDIR\.upgrade-backup\CollectiveIntelligence.exe" "$INSTDIR\CollectiveIntelligence.exe"
    IfFileExists "$INSTDIR\.upgrade-backup\CollectiveIntelligence.exe.config" 0 +2
      Rename "$INSTDIR\.upgrade-backup\CollectiveIntelligence.exe.config" "$INSTDIR\CollectiveIntelligence.exe.config"
    IfFileExists "$INSTDIR\.upgrade-backup\Microsoft.Web.WebView2.Core.dll" 0 +2
      Rename "$INSTDIR\.upgrade-backup\Microsoft.Web.WebView2.Core.dll" "$INSTDIR\Microsoft.Web.WebView2.Core.dll"
    IfFileExists "$INSTDIR\.upgrade-backup\Microsoft.Web.WebView2.WinForms.dll" 0 +2
      Rename "$INSTDIR\.upgrade-backup\Microsoft.Web.WebView2.WinForms.dll" "$INSTDIR\Microsoft.Web.WebView2.WinForms.dll"
    IfFileExists "$INSTDIR\.upgrade-backup\WebView2Loader.dll" 0 +2
      Rename "$INSTDIR\.upgrade-backup\WebView2Loader.dll" "$INSTDIR\WebView2Loader.dll"
    IfFileExists "$INSTDIR\.upgrade-backup\component-manifest.json" 0 +2
      Rename "$INSTDIR\.upgrade-backup\component-manifest.json" "$INSTDIR\component-manifest.json"
    RMDir /r "$INSTDIR\.upgrade-backup"
  done_rollback:
FunctionEnd

Function un.onInit
  StrCpy $IsIsolated "0"
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/ISOLATED" $R1
  IfErrors +2 0
    StrCpy $IsIsolated "1"
FunctionEnd

Section
  SetShellVarContext current
  Call EnsureNotRunning

  ; Back up previous installation into $INSTDIR\.upgrade-backup before copying new files
  ; so an interrupted or failed upgrade rolls back cleanly without damaging the old version.
  ; User data lives outside $INSTDIR (under %USERPROFILE%\.collective-intelligence*) and is never touched.
  Call BackupExistingInstall

  ClearErrors
  SetOutPath "$INSTDIR"
  File /r "${PAYLOAD}\*.*"
  IfErrors missing_component 0

  StrCmp $SimulateUpgradeFail "1" missing_component 0

  ; Post-install integrity verification for core components.
  IfFileExists "$INSTDIR\CollectiveIntelligence.exe" 0 missing_component
  IfFileExists "$INSTDIR\application\node.exe" 0 missing_component
  IfFileExists "$INSTDIR\application\app\start.js" 0 missing_component
  IfFileExists "$INSTDIR\component-manifest.json" 0 missing_component
  Goto components_ok

  missing_component:
    Call RollbackUpgrade
    IfSilent +2 0
      MessageBox MB_OK|MB_ICONSTOP "安装后的核心组件校验失败，已自动回滚至先前版本。请检查杀毒软件拦截或磁盘空间后重试。"
    SetErrorLevel 3
    Abort

  components_ok:
  RMDir /r "$INSTDIR\.upgrade-backup"
  WriteUninstaller "$INSTDIR\Uninstall.exe"

  StrCmp $IsIsolated "1" skip_system_integration 0
    CreateShortCut "$SMPROGRAMS\群体智能.lnk" "$INSTDIR\CollectiveIntelligence.exe"
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\CollectiveIntelligence" "DisplayName" "群体智能"
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\CollectiveIntelligence" "DisplayVersion" "${VERSION}"
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\CollectiveIntelligence" "DisplayIcon" "$INSTDIR\CollectiveIntelligence.exe"
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\CollectiveIntelligence" "InstallLocation" "$INSTDIR"
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\CollectiveIntelligence" "UninstallString" "$\"$INSTDIR\Uninstall.exe$\""
    WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\CollectiveIntelligence" "NoModify" 1
    WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\CollectiveIntelligence" "NoRepair" 1
  skip_system_integration:
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  Call un.EnsureNotRunning
  !include "${REMOVE_LIST}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"

  StrCmp $IsIsolated "1" skip_un_system_integration 0
    Delete "$SMPROGRAMS\群体智能.lnk"
    DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\CollectiveIntelligence"
  skip_un_system_integration:
SectionEnd
