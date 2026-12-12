Unicode true
!include "MUI2.nsh"
!include "x64.nsh"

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

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "此安装包需要 64 位 Windows。"
    Abort
  ${EndIf}
FunctionEnd

Section
  SetShellVarContext current
  SetOutPath "$INSTDIR"
  File /r "${PAYLOAD}\*.*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortCut "$SMPROGRAMS\群体智能.lnk" "$INSTDIR\CollectiveIntelligence.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\CollectiveIntelligence" "DisplayName" "群体智能"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\CollectiveIntelligence" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\CollectiveIntelligence" "DisplayIcon" "$INSTDIR\CollectiveIntelligence.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\CollectiveIntelligence" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\CollectiveIntelligence" "UninstallString" "$\"$INSTDIR\Uninstall.exe$\""
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\CollectiveIntelligence" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\CollectiveIntelligence" "NoRepair" 1
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  !include "${REMOVE_LIST}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  Delete "$SMPROGRAMS\群体智能.lnk"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\CollectiveIntelligence"
SectionEnd
