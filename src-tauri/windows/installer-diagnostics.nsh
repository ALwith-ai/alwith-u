; Keep Tauri's close and abort behavior while reporting the Restart Manager results.
; Tauri includes this file after utils.nsh and before expanding the macro.
!macroundef CheckIfAppIsRunning
!macro CheckIfAppIsRunning executablePath productName
  !define UniqueID ${__LINE__}
  nsis_tauri_utils::StrReplace "$(appRunning)" "{{product_name}}" "${productName}"
  Pop $R1
  nsis_tauri_utils::StrReplace "$(appRunningOkKill)" "{{product_name}}" "${productName}"
  Pop $R2
  nsis_tauri_utils::StrReplace "$(failedToKillApp)" "{{product_name}}" "${productName}"
  Pop $R3

  !insertmacro RestartManager_StartSession $R0
  ${If} $R0 != ""
    !insertmacro RestartManager_RegisterFile $R0 "${executablePath}"
    ${If} $0 = 0
      System::Call 'RSTRTMGR::RmGetList(p R0, *i .r1, *i .r2, p 0, *i .r3) i .r0'
      ${If} $0 = ${ERROR_MORE_DATA}
        StrCpy $R5 $3
        IfSilent shutdown_${UniqueID} 0
        ${If} $PassiveMode != 1
          MessageBox MB_OKCANCEL $R2 IDOK shutdown_${UniqueID} IDCANCEL cancel_${UniqueID}
        ${EndIf}
        shutdown_${UniqueID}:
          System::Call 'RSTRTMGR::RmShutdown(p R0, i ${RmForceShutdown}, p 0) i .r0'
          ${If} $0 != 0
            StrCpy $R4 $0
            ; Query again before ending the session to see whether the executable is still in use.
            System::Call 'RSTRTMGR::RmGetList(p R0, *i .r1, *i .r2, p 0, *i .r3) i .r0'
            StrCpy $R3 "$R3$\r$\nWindows Restart Manager: RmShutdown=$R4, initial reboot reasons=$R5, follow-up RmGetList=$0"
            ${If} $0 = 0
            ${OrIf} $0 = ${ERROR_MORE_DATA}
              StrCpy $R3 "$R3, remaining processes=$1, follow-up reboot reasons=$3"
            ${EndIf}
            !insertmacro RestartManager_EndSession $R0
            IfSilent silent_${UniqueID} 0
            Abort $R3
            silent_${UniqueID}:
              System::Call 'kernel32::AttachConsole(i -1)i.r0'
              ${If} $0 != 0
                System::Call 'kernel32::GetStdHandle(i -11)i.r0'
                System::Call 'kernel32::SetConsoleTextAttribute(i r0, i 0x0004)'
                FileWrite $0 "$R3$\r$\n"
              ${EndIf}
              Abort
          ${EndIf}
          Goto done_${UniqueID}
        cancel_${UniqueID}:
          !insertmacro RestartManager_EndSession $R0
          Abort $R1
        done_${UniqueID}:
      ${EndIf}
    ${EndIf}
    !insertmacro RestartManager_EndSession $R0
  ${EndIf}
  !undef UniqueID
!macroend
