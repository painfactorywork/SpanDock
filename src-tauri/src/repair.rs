use std::{os::windows::process::CommandExt, process::Command, path::Path};
use windows::{core::HSTRING, Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK}};

const FILES: &[(&str,u64)] = include!(concat!(env!("OUT_DIR"), "/runtime_files.rs"));

fn intact(root: &Path) -> bool {
    FILES.iter().all(|(file,size)| root.join(file).metadata()
        .is_ok_and(|info| info.is_file() && info.len()==*size))
}

pub fn notify(message: &str) {
    unsafe { MessageBoxW(None, &HSTRING::from(message), &HSTRING::from("SpanDock"), MB_OK|MB_ICONERROR); }
}

pub fn ensure_runtime() -> Result<(),String> {
    if cfg!(debug_assertions) || FILES.is_empty() {return Ok(())}
    let exe=std::env::current_exe().map_err(|e|e.to_string())?;
    let root=exe.parent().ok_or("インストール先が不明です")?.join("DockRuntime/x64");
    if intact(&root) {return Ok(())}
    let system=std::env::var_os("SystemRoot").ok_or("Windows が見つかりません")?;
    let status=Command::new(Path::new(&system).join("System32/WindowsPowerShell/v1.0/powershell.exe"))
        .args(["-NoLogo","-NonInteractive","-NoProfile","-Command",include_str!("../windows/repair-runtime.ps1")])
        .env("SPANDOCK_RUNTIME_DIR",&root)
        .creation_flags(0x08000000)
        .status().map_err(|e|e.to_string())?;
    if status.success() && intact(&root) {return Ok(())}
    Err("WebView2 の不足ファイルを復元できませんでした。ネット接続と空き容量を確認して再起動するか、SpanDock を上書きインストールしてください。".into())
}
