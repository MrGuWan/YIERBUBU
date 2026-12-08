use std::{
    env, io,
    os::windows::ffi::OsStrExt,
    path::PathBuf,
    sync::atomic::{AtomicBool, Ordering},
};

use tauri::{async_runtime, Manager, WebviewWindow};
use windows::{
    core::{w, Owned, PCWSTR},
    Win32::{
        Foundation::{ERROR_CANCELLED, ERROR_INVALID_PARAMETER, HWND, WAIT_OBJECT_0, WAIT_TIMEOUT},
        Security::{GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY},
        System::{
            Com::{
                CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
            },
            Threading::{
                GetCurrentProcess, OpenProcess, OpenProcessToken, WaitForSingleObject,
                PROCESS_SYNCHRONIZE,
            },
        },
        UI::{
            Shell::{ShellExecuteExW, SEE_MASK_FLAG_NO_UI, SEE_MASK_NOASYNC, SHELLEXECUTEINFOW},
            WindowsAndMessaging::SW_SHOWNORMAL,
        },
    },
};

const RESTART_ARG: &str = "--game-mode-restart-from";
static RESTARTING: AtomicBool = AtomicBool::new(false);

pub fn is_elevated() -> bool {
    let mut token = Owned::default();
    let mut elevation = TOKEN_ELEVATION::default();
    let mut returned = 0;
    unsafe {
        OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut *token).is_ok()
            && GetTokenInformation(
                *token,
                TokenElevation,
                Some(std::ptr::from_mut(&mut elevation).cast()),
                size_of::<TOKEN_ELEVATION>() as u32,
                &mut returned,
            )
            .is_ok()
            && elevation.TokenIsElevated != 0
    }
}

pub fn prepare_startup() -> io::Result<()> {
    let elevated = is_elevated();
    let mut args = env::args_os().skip(1);
    if args.next().is_some_and(|arg| arg == RESTART_ARG) {
        let predecessor = args
            .next()
            .and_then(|arg| arg.to_str()?.parse::<u32>().ok())
            .filter(|pid| *pid != 0 && *pid != std::process::id())
            .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "invalid restart PID"))?;
        if !elevated {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "elevation required",
            ));
        }
        // Wait for the old instance to finish saving and release Tauri's single-instance lock.
        match unsafe { OpenProcess(PROCESS_SYNCHRONIZE, false, predecessor) } {
            Ok(process) => {
                let process = unsafe { Owned::new(process) };
                match unsafe { WaitForSingleObject(*process, 15_000) } {
                    WAIT_OBJECT_0 => {}
                    WAIT_TIMEOUT => {
                        return Err(io::Error::new(
                            io::ErrorKind::TimedOut,
                            "previous instance is still running",
                        ));
                    }
                    _ => return Err(io::Error::last_os_error()),
                }
            }
            Err(error) if error.code() == ERROR_INVALID_PARAMETER.to_hresult() => {}
            Err(error) => return Err(io::Error::other(error)),
        }
    }
    if elevated && env::var_os("WEBVIEW2_USER_DATA_FOLDER").is_none() {
        if let Some(local_app_data) = env::var_os("LOCALAPPDATA") {
            // WebView2 processes at different integrity levels need separate browser profiles.
            let profile = PathBuf::from(local_app_data)
                .join("local.yierbubu.app")
                .join("WebView2-Admin");
            env::set_var("WEBVIEW2_USER_DATA_FOLDER", profile);
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn restart_in_game_mode(window: WebviewWindow) -> Result<(), String> {
    if window.label() != "settings" {
        return Err("请从桌宠设置开启游戏模式。".into());
    }
    if is_elevated() {
        return Err("游戏模式已开启。".into());
    }
    if RESTARTING.swap(true, Ordering::Relaxed) {
        return Err("YIERBUBU 正在重启。".into());
    }

    let app = window.app_handle().clone();
    let launched =
        async_runtime::spawn_blocking(move || launch_elevated(window.hwnd().unwrap_or_default()))
            .await
            .map_err(|error| format!("无法重启 YIERBUBU：{error}"))
            .and_then(|result| result);
    if launched.is_ok() {
        app.exit(0);
    } else {
        RESTARTING.store(false, Ordering::Relaxed);
    }
    launched
}

fn launch_elevated(owner: HWND) -> Result<(), String> {
    let exe = env::current_exe().map_err(|error| format!("无法找到 YIERBUBU 程序：{error}"))?;
    let file: Vec<_> = exe.as_os_str().encode_wide().chain([0]).collect();
    let args: Vec<_> = format!("{RESTART_ARG} {}", std::process::id())
        .encode_utf16()
        .chain([0])
        .collect();
    let mut launch = SHELLEXECUTEINFOW {
        cbSize: size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI,
        hwnd: owner,
        lpVerb: w!("runas"),
        lpFile: PCWSTR(file.as_ptr()),
        lpParameters: PCWSTR(args.as_ptr()),
        nShow: SW_SHOWNORMAL.0,
        ..Default::default()
    };
    let result = unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE)
            .ok()
            .map_err(|error| format!("无法请求 Windows 管理员权限：{error}"))?;
        let result = ShellExecuteExW(&mut launch);
        CoUninitialize();
        result
    };
    result.map_err(|error| {
        if error.code() == ERROR_CANCELLED.to_hresult() {
            "已取消管理员授权。".into()
        } else {
            format!("无法以管理员身份重启 YIERBUBU：{error}")
        }
    })
}
