; Closing the SpaleStudio that is open before its files are replaced or removed.
;
; SpaleStudio.exe is several processes: the window, and one `SpaleStudio.exe --mcp-memory` for every agent, also for
; agents outside of SpaleStudio. tauri-bundler's own check asks Windows once to close them all. When the window went,
; its agents went too, Windows found some of the processes on its list gone, called that a failure, and the installer
; stopped with "Failed to kill SpaleStudio", although nothing was running any more. So here the answer is not asked
; for: what counts is whether any of them is still there.
;
; The programs are also set aside under another name first. A running program can be renamed but not written over, and
; an agent starts its memory again as soon as it has lost it, which would lock the file in the middle of the copying.
;
; Checked by scripts/check-installer-running.mjs.

!macro SpaleCloseFunctions un

; Counts the processes that run from this folder's programs, and with 1 on the stack ends them.
; In: 0 or 1. Out: how many there were. Other programs that only have the files open are neither counted nor ended.
Function ${un}SpaleRunning
  Exch $R9
  Push $0
  Push $1
  Push $2
  Push $3
  Push $4
  Push $5
  Push $6
  Push $7
  Push $8
  Push $9
  StrCpy $9 0
  !insertmacro RestartManager_StartSession $1
  ${If} $1 != ""
    !insertmacro RestartManager_RegisterFile $1 "$INSTDIR\${MAINBINARYNAME}.exe"
    !insertmacro RestartManager_RegisterFile $1 "$INSTDIR\${MAINBINARYNAME}.exe.old"
    !insertmacro RestartManager_RegisterFile $1 "$INSTDIR\agent-browser\agent-browser.exe"
    !insertmacro RestartManager_RegisterFile $1 "$INSTDIR\agent-browser\agent-browser.exe.old"
    System::Call 'RSTRTMGR::RmGetList(i r1, *i .r2, *i 0, p 0, *i .r3) i .r0'
    ${If} $0 = 234 ; there are some: $2 of them, and room for a few that start meanwhile
      IntOp $2 $2 + 16
      IntOp $3 $2 * 668 ; the size of RM_PROCESS_INFO, which begins with the process id
      System::Alloc $3
      Pop $4
      System::Call 'RSTRTMGR::RmGetList(i r1, *i .r3, *i r2r2, p r4, *i .r3) i .r0'
      ${If} $0 = 0
      ${AndIf} $2 > 0
        IntOp $2 $2 - 1
        ${For} $5 0 $2
          IntOp $6 $5 * 668
          IntPtrOp $6 $4 + $6
          System::Call '*$6(i .r6)'
          System::Call 'kernel32::OpenProcess(i 0x1000, i 0, i r6) p .r7'
          ${If} $7 P<> 0
            StrCpy $8 ""
            System::Call 'kernel32::QueryFullProcessImageNameW(p r7, i 0, w .r8, *i ${NSIS_MAX_STRLEN})'
            System::Call 'kernel32::CloseHandle(p r7)'
            StrLen $0 "$INSTDIR\"
            StrCpy $8 $8 $0
            ${If} $8 == "$INSTDIR\"
              IntOp $9 $9 + 1
              ${If} $R9 = 1
                System::Call 'kernel32::OpenProcess(i 1, i 0, i r6) p .r7'
                ${If} $7 P<> 0
                  System::Call 'kernel32::TerminateProcess(p r7, i 0)'
                  System::Call 'kernel32::CloseHandle(p r7)'
                ${EndIf}
              ${EndIf}
            ${EndIf}
          ${EndIf}
        ${Next}
      ${EndIf}
      System::Free $4
    ${EndIf}
    !insertmacro RestartManager_EndSession $1
  ${EndIf}
  StrCpy $R9 $9
  Pop $9
  Pop $8
  Pop $7
  Pop $6
  Pop $5
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Pop $0
  Exch $R9
FunctionEnd

; Asks, unless nobody is there to answer, and has Windows close SpaleStudio as it does for an update: it can still
; keep what is open. Stays in the page, or stops the installation, when the person says no.
Function ${un}SpaleAskToClose
  Push $0
  Push $1
  Push 0
  Call ${un}SpaleRunning
  Pop $0
  ${If} $0 > 0
    ${IfNot} ${Silent}
    ${AndIf} $PassiveMode <> 1
      MessageBox MB_OKCANCEL|MB_ICONINFORMATION "$(spaleCloseRunning)" IDOK +4
        Pop $1
        Pop $0
        Abort
    ${EndIf}
    !insertmacro RestartManager_StartSession $1
    ${If} $1 != ""
      !insertmacro RestartManager_RegisterFile $1 "$INSTDIR\${MAINBINARYNAME}.exe"
      !insertmacro RestartManager_Shutdown $1
      !insertmacro RestartManager_EndSession $1
    ${EndIf}
  ${EndIf}
  Pop $1
  Pop $0
FunctionEnd

; Waits until none is left. Those that did not go within a second are ended. One that runs as administrator cannot be,
; and SpaleStudio's own of that kind goes by itself within half a minute.
Function ${un}SpaleWaitClosed
  Push $0
  Push $1
  StrCpy $1 0
  ${Do}
    ${If} $1 < 4
      Push 0
    ${Else}
      Push 1
    ${EndIf}
    Call ${un}SpaleRunning
    Pop $0
    ${If} $0 = 0
      ${ExitDo}
    ${EndIf}
    IntOp $1 $1 + 1
    ${If} $1 >= 140
      ${If} ${Silent}
      ${OrIf} $PassiveMode = 1
        ${ExitDo} ; its files are set aside, so it does not stand in the way
      ${EndIf}
      StrCpy $1 0
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(spaleStillRunning)" IDRETRY +4
        Pop $1
        Pop $0
        Abort
    ${EndIf}
    Sleep 250
  ${Loop}
  Pop $1
  Pop $0
FunctionEnd

; Puts the programs back when the installation did not get as far as writing the new ones.
Function ${un}SpalePutBack
  ${IfNot} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
    Rename "$INSTDIR\${MAINBINARYNAME}.exe.old" "$INSTDIR\${MAINBINARYNAME}.exe"
  ${EndIf}
  ${IfNot} ${FileExists} "$INSTDIR\agent-browser\agent-browser.exe"
    Rename "$INSTDIR\agent-browser\agent-browser.exe.old" "$INSTDIR\agent-browser\agent-browser.exe"
  ${EndIf}
FunctionEnd

!macroend

!macro SpaleDeleteOld
  Delete "$INSTDIR\${MAINBINARYNAME}.exe.old"
  Delete "$INSTDIR\agent-browser\agent-browser.exe.old"
!macroend

!macro SpaleClose un
  Call ${un}SpaleAskToClose
  !insertmacro SpaleDeleteOld
  Rename "$INSTDIR\${MAINBINARYNAME}.exe" "$INSTDIR\${MAINBINARYNAME}.exe.old"
  Rename "$INSTDIR\agent-browser\agent-browser.exe" "$INSTDIR\agent-browser\agent-browser.exe.old"
  Call ${un}SpaleWaitClosed
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro SpaleClose ""
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro SpaleDeleteOld
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro SpaleClose "un."
  !insertmacro SpaleDeleteOld
!macroend
