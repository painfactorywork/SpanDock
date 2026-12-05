Var SpanDockUpdateSession

!macro NSIS_HOOK_PREINSTALL
  ${If} $UpdateMode == 1
    ; The old process exits immediately after launching this updater.
    ; Let Windows finish closing it before the standard installer checks access.
    Push $0
    Push $1
    Push $2
    Push $3
    Push $4
    !insertmacro RestartManager_StartSession $SpanDockUpdateSession
    ${If} $SpanDockUpdateSession != ""
      !insertmacro RestartManager_RegisterFile $SpanDockUpdateSession "$INSTDIR\${MAINBINARYNAME}.exe"
      ${If} $0 == 0
        StrCpy $4 20
        ${DoWhile} $4 > 0
          System::Call 'RSTRTMGR::RmGetList(p $SpanDockUpdateSession, *i .r1, *i .r2, p 0, *i .r3) i .r0'
          ${If} $0 != ${ERROR_MORE_DATA}
            ${ExitDo}
          ${EndIf}
          Sleep 500
          IntOp $4 $4 - 1
        ${Loop}
      ${EndIf}
      !insertmacro RestartManager_EndSession $SpanDockUpdateSession
    ${EndIf}
    Pop $4
    Pop $3
    Pop $2
    Pop $1
    Pop $0
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\dualdock.exe"
    !insertmacro CheckIfAppIsRunning "$INSTDIR\dualdock.exe" "${PRODUCTNAME}"
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  Push $0
  ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "SpanDock"
  ${If} $0 == "$INSTDIR\dualdock.exe"
  ${OrIf} $0 == "$INSTDIR\dualdock.exe "
  ${OrIf} $0 == '$\"$INSTDIR\dualdock.exe$\"'
  ${OrIf} $0 == '$\"$INSTDIR\dualdock.exe$\" '
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "SpanDock" '$\"$INSTDIR\SpanDock.exe$\"'
  ${EndIf}
  Pop $0
!macroend
