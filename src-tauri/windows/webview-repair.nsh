; The bundled installer checks EdgeUpdate registration before installing. Verify the
; registered runtime files as well so a partial update doesn't pass that check.
!define SPANDOCK_WEBVIEW2_APP_GUID "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
Var DualDockWebViewReady

Function DualDockCheckWebView
  Push $0
  Push $1
  StrCpy $DualDockWebViewReady 0
  SetRegView 32
  ReadRegStr $0 HKLM "SOFTWARE\Microsoft\EdgeUpdate\Clients\${SPANDOCK_WEBVIEW2_APP_GUID}" "pv"
  ${If} $0 != ""
    StrCpy $1 "$PROGRAMFILES32\Microsoft\EdgeWebView\Application\$0"
  ${Else}
    ReadRegStr $0 HKCU "SOFTWARE\Microsoft\EdgeUpdate\Clients\${SPANDOCK_WEBVIEW2_APP_GUID}" "pv"
    StrCpy $1 "$LOCALAPPDATA\Microsoft\EdgeWebView\Application\$0"
  ${EndIf}
  SetRegView lastused
  ${If} $0 != ""
  ${AndIf} ${FileExists} "$1\msedgewebview2.exe"
  ${AndIf} ${FileExists} "$1\msedge.dll"
    StrCpy $DualDockWebViewReady 1
  ${EndIf}
  Pop $1
  Pop $0
FunctionEnd

!macro NSIS_HOOK_PREINSTALL
  Call DualDockCheckWebView
  ${If} $DualDockWebViewReady == 0
    ${If} ${FileExists} "$PROGRAMFILES32\Microsoft\EdgeUpdate\MicrosoftEdgeUpdate.exe"
      DetailPrint "Microsoft Edge WebView2 Runtime repair"
      ; Use the same application and arguments as the Windows Modify action.
      ExecShellWait "runas" "$PROGRAMFILES32\Microsoft\EdgeUpdate\MicrosoftEdgeUpdate.exe" "/install appguid=${SPANDOCK_WEBVIEW2_APP_GUID}&appname=Microsoft%20Edge%20WebView&needsadmin=true&repairtype=windowsonlinerepair /installsource offline" SW_SHOWNORMAL
      Call DualDockCheckWebView
    ${EndIf}
    ${If} $DualDockWebViewReady == 0
      SetErrorLevel 1
      ${If} $LANGUAGE == 1041
        Abort "WebView2 を確認できませんでした。インターネットに接続し、Microsoft Edge WebView2 Runtime の修復を許可してから、セットアップを再度実行してください。"
      ${Else}
        Abort "WebView2 is unavailable. Connect to the internet, allow Microsoft Edge WebView2 Runtime repair, and run setup again."
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend
