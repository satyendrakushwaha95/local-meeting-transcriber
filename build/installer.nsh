; Upgrading and uninstalling wait until you have quit the app. The standard behaviour ends it by force, which could cut
; off a recording. Get-Process does not work here: the installer is a 32-bit program, which cannot see the path of a
; 64-bit one that way.
!macro customCheckAppRunning
  ask_again:
    nsExec::Exec `"$PowerShellPath" -NoProfile -NonInteractive -C "if (Get-CimInstance Win32_Process -Filter \"Name='${APP_EXECUTABLE_FILENAME}'\" | ? { $$_.ExecutablePath -and $$_.ExecutablePath.StartsWith('$INSTDIR\', 'OrdinalIgnoreCase') }) { exit 0 } else { exit 1 }"`
    Pop $R0
    ${if} $R0 == 0
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "${PRODUCT_NAME} is running.$\r$\n$\r$\nStop any recording, quit the app from its icon beside the clock, then press Retry." /SD IDCANCEL IDRETRY ask_again
      SetErrorLevel 3
      Quit
    ${endIf}
!macroend

; "Start with Windows" is set by the app, so the installer has to remove it. An upgrade keeps it.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Meeting Transcriber"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "Meeting Transcriber"
  ${endIf}
!macroend
