; 安装/卸载钩子（docs/packaging.md §3）。
; 「覆盖安装沿用上次路径」由 electron-builder 的 initMultiUser 完成：
; 它读取 HKCU/HKLM 的 "Software\<appGUID>" InstallLocation 作为 $INSTDIR。
; 这里只补它不做的事：运行中进程检查、记录 userData 路径供卸载器删除。

!macro customInit
  ; perMachine 时 initMultiUser 已把 shell context 切到 all，$APPDATA 会变成 ProgramData。
  ; 记录路径前临时切回当前用户，否则卸载器会去删 C:\ProgramData\milkypuffie（不存在），
  ; 真正的 settings/auth/缓存反而留下。
  !ifdef INSTALL_MODE_PER_ALL_USERS
    SetShellVarContext current
  !endif
  WriteRegStr HKCU "Software\milkypuffie" "UserDataPath" "$APPDATA\milkypuffie"
  WriteRegStr HKCU "Software\milkypuffie" "UserCachePath" "$LOCALAPPDATA\milkypuffie"
  !ifdef INSTALL_MODE_PER_ALL_USERS
    SetShellVarContext all
  !endif

  ; 升级会替换正在使用的 exe 与 asar
  ${nsProcess::FindProcess} "milkypuffie.exe" $R0
  ${If} $R0 == 0
    ${If} ${Silent}
      ; 静默安装不弹窗：用非零退出码告诉调用方失败
      SetErrorLevel 2
    ${Else}
      MessageBox MB_OK|MB_ICONEXCLAMATION "奶泡芙芙正在运行，请先退出后再安装。"
    ${EndIf}
    Quit
  ${EndIf}
!macroend

; electron-builder 升级时会跳过内置目录页（skipPageIfUpdated）。这里补一个只在升级时出现的
; 目录页：默认就是上次安装位置，仍可修改（docs/packaging.md §3.2）。全新安装不显示这一页。
!macro customPageAfterChangeDir
  ; 模板在这里已经把 MUI_PAGE_CUSTOMFUNCTION_PRE 指向 instFilesPre（补应用名子目录），
  ; 先摘掉给升级专用目录页用，用完再恢复。
  !ifdef MUI_PAGE_CUSTOMFUNCTION_PRE
    !undef MUI_PAGE_CUSTOMFUNCTION_PRE
  !endif
  !define MUI_PAGE_CUSTOMFUNCTION_PRE milkypuffieUpdateDirPre
  !insertmacro MUI_PAGE_DIRECTORY
  !ifdef MUI_PAGE_CUSTOMFUNCTION_PRE
    !undef MUI_PAGE_CUSTOMFUNCTION_PRE
  !endif
  !ifdef allowToChangeInstallationDirectory
    !define MUI_PAGE_CUSTOMFUNCTION_PRE instFilesPre
  !endif

  Function milkypuffieUpdateDirPre
    ${IfNot} ${isUpdated}
      Abort
    ${EndIf}
  FunctionEnd
!macroend

!macro customUnInstall
  ; 静默卸载（/S）默认保留数据且不弹窗。覆盖升级时旧卸载器就是静默运行，
  ; 而新安装器已在 customInit 先写入新的路径记录：此时绝不能删本程序的注册表键，
  ; 否则升级完成后 GUI 卸载读不到路径，勾选「是」也会删不到任何数据。
  ${If} ${Silent}
    ${IfNot} ${isUpdated}
      DeleteRegKey HKCU "Software\milkypuffie"
    ${EndIf}
  ${Else}
    ; 卸载器要删除 Program Files 里的文件，先要求退出应用
    ${nsProcess::FindProcess} "milkypuffie.exe" $R0
    ${If} $R0 == 0
      MessageBox MB_OK|MB_ICONEXCLAMATION "奶泡芙芙正在运行，请先退出后再卸载。"
      Quit
    ${EndIf}

    ; 默认按钮是「否」：回车不会误删设置/登录态/缓存
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "同时删除设置、登录态与缓存？$\r$\n（不会删除你选择的归档目录）" IDNO milkypuffie_keep

    ; perMachine 下卸载器的 shell context 是 all（$APPDATA 指向 ProgramData）。
    ; 切回 current 拿到当前用户的真实路径，并只删与安装时记录完全一致的目录，
    ; 注册表被篡改或提权到别的账户时一律跳过（宁可留，不误删）。
    SetShellVarContext current
    ReadRegStr $R0 HKCU "Software\milkypuffie" "UserDataPath"
    StrCpy $R1 "$APPDATA\milkypuffie"
    ${If} $R0 == $R1
      RMDir /r "$R0"
    ${EndIf}
    ReadRegStr $R0 HKCU "Software\milkypuffie" "UserCachePath"
    StrCpy $R1 "$LOCALAPPDATA\milkypuffie"
    ${If} $R0 == $R1
      RMDir /r "$R0"
    ${EndIf}
    ; electron-builder 每次安装会把安装包复制到 Local 的 update 缓存目录（约 190 MB），卸载时一并清掉
    StrCpy $R1 "$LOCALAPPDATA\milkypuffie-updater"
    RMDir /r "$R1"
    SetShellVarContext all

  milkypuffie_keep:
    DeleteRegKey HKCU "Software\milkypuffie"
  ${EndIf}
!macroend