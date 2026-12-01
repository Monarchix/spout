; Spout installer hooks (Tauri NSIS).
;
; Spout downloads its own tools (uv, Python, spotDL, yt-dlp, ffmpeg) into
; "$INSTDIR\deps" at first start, about 1 GB. The stock uninstaller only
; removes the files it installed, so that folder would stay behind.
;
; It is removed only when the person ticks "Delete the application data" on
; the uninstall page, and never during an update: an upgrade runs the old
; uninstaller first, and the tools should survive it instead of being
; downloaded again. Songs, settings and history are never touched here
; (songs live in the output folder, settings in %APPDATA%\SpotDL_GUI).

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    RmDir /r "$INSTDIR\deps"
    RMDir "$INSTDIR"
  ${EndIf}
!macroend
