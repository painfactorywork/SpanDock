use std::path::PathBuf;
use windows::{
    core::w,
    Win32::{
        Foundation::HWND,
        System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED},
        UI::Shell::{FileSaveDialog, IFileSaveDialog, SIGDN_FILESYSPATH},
    },
};

fn select_file(owner: usize) -> Result<Option<PathBuf>, String> {
    struct Apartment;
    impl Drop for Apartment {
        fn drop(&mut self) { unsafe { CoUninitialize(); } }
    }
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok().map_err(|error| error.to_string())?;
        let _apartment = Apartment;
        let dialog: IFileSaveDialog = CoCreateInstance(&FileSaveDialog, None, CLSCTX_INPROC_SERVER)
            .map_err(|error| error.to_string())?;
        dialog.SetTitle(w!("SpanDock設定を書き出す")).map_err(|error| error.to_string())?;
        dialog.SetDefaultExtension(w!("json")).map_err(|error| error.to_string())?;
        dialog.SetFileName(w!("SpanDock-settings.json")).map_err(|error| error.to_string())?;
        if let Err(error) = dialog.Show(Some(HWND(owner as _))) {
            if error.code().0 == 0x800704c7_u32 as i32 { return Ok(None); }
            return Err(error.to_string());
        }
        let item = dialog.GetResult().map_err(|error| error.to_string())?;
        let name = item.GetDisplayName(SIGDN_FILESYSPATH).map_err(|error| error.to_string())?;
        let path = name.to_string();
        CoTaskMemFree(Some(name.0.cast()));
        path.map(PathBuf::from).map(Some).map_err(|error| error.to_string())
    }
}

#[tauri::command]
pub async fn save_settings_export(
    window: tauri::WebviewWindow,
    payload: serde_json::Value,
) -> Result<Option<String>, String> {
    if window.label() != "settings" { return Err("設定画面から書き出してください。".into()); }
    if payload["format"] != "dualdock-settings" || payload["version"] != 1 {
        return Err("設定ファイルの形式が正しくありません。".into());
    }
    let data = serde_json::to_vec_pretty(&payload).map_err(|error| error.to_string())?;
    if data.len() > 1024 * 1024 { return Err("設定ファイルは1 MB以内にしてください。".into()); }
    let owner = window.hwnd().map_err(|error| error.to_string())?.0 as usize;
    tauri::async_runtime::spawn_blocking(move || {
        let Some(path) = select_file(owner)? else { return Ok(None); };
        crate::usage_integration::write_atomic(&path, &data).map_err(|error| error.to_string())?;
        Ok(Some(path.to_string_lossy().into_owned()))
    }).await.map_err(|error| error.to_string())?
}
