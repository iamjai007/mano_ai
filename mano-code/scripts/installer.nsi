; Mano Code — Per-User NSIS Windows Installer Script
!include "MUI2.nsh"

!ifndef APP_DIR
  !define APP_DIR "..\dist\ManoCode-win32-x64"
!endif
!ifndef OUT_FILE
  !define OUT_FILE "..\dist\Mano Code Setup 1.0.0.exe"
!endif
!ifndef ICON_FILE
  !define ICON_FILE "..\assets\mano-code.ico"
!endif

Name "Mano Code"
OutFile "${OUT_FILE}"
InstallDir "$LOCALAPPDATA\Programs\Mano Code"
InstallDirRegKey HKCU "Software\ManoAI\ManoCode" "InstallLocation"
RequestExecutionLevel user
SetCompressor zlib
ShowInstDetails show
ShowUnInstDetails show

!define MUI_ABORTWARNING
!define MUI_ICON "${ICON_FILE}"
!define MUI_UNICON "${ICON_FILE}"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\Mano Code.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Launch Mano Code (Open-Source AI IDE)"
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"

Section "Mano Code IDE" SecMain
  SetOutPath "$INSTDIR"
  File /r "${APP_DIR}\*.*"

  WriteUninstaller "$INSTDIR\Uninstall Mano Code.exe"

  ; Start Menu & Desktop shortcuts
  CreateDirectory "$SMPROGRAMS\Mano Code"
  CreateShortcut "$SMPROGRAMS\Mano Code\Mano Code.lnk" "$INSTDIR\Mano Code.exe" "" "$INSTDIR\Mano Code.exe" 0
  CreateShortcut "$SMPROGRAMS\Mano Code\Uninstall Mano Code.lnk" "$INSTDIR\Uninstall Mano Code.exe" "" "$INSTDIR\Uninstall Mano Code.exe" 0
  CreateShortcut "$DESKTOP\Mano Code.lnk" "$INSTDIR\Mano Code.exe" "" "$INSTDIR\Mano Code.exe" 0

  ; Add/Remove Programs registry (HKCU, no admin needed)
  WriteRegStr HKCU "Software\ManoAI\ManoCode" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ManoCode" "DisplayName" "Mano Code"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ManoCode" "DisplayVersion" "1.0.0"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ManoCode" "Publisher" "Mano AI"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ManoCode" "DisplayIcon" "$INSTDIR\Mano Code.exe,0"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ManoCode" "UninstallString" '"$INSTDIR\Uninstall Mano Code.exe"'
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ManoCode" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ManoCode" "NoRepair" 1
SectionEnd

Section "Uninstall"
  Delete "$DESKTOP\Mano Code.lnk"
  RMDir /r "$SMPROGRAMS\Mano Code"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ManoCode"
  DeleteRegKey HKCU "Software\ManoAI\ManoCode"
SectionEnd
