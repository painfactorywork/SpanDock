use serde::Serialize;
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    process::Command,
};

fn open(path: &str) -> Result<(), String> {
    let status = Command::new("/usr/bin/open")
        .arg(path)
        .status()
        .map_err(|error| error.to_string())?;
    if status.success() {
        Ok(())
    } else {
        Err("指定された項目を開けませんでした。".into())
    }
}

pub(crate) fn launch(target: &str) -> Result<(), String> {
    if target == "." {
        let home = std::env::var("HOME").map_err(|error| error.to_string())?;
        return open(&home);
    }
    if target.starts_with('/') {
        return open(target);
    }
    if reqwest::Url::parse(target)
        .is_ok_and(|url| matches!(url.scheme(), "https" | "http") && url.host().is_some())
    {
        return open(target);
    }
    Err("アプリのパスまたはWebアドレスを指定してください。".into())
}

#[derive(Serialize)]
pub(crate) struct Application {
    name: String,
    path: String,
}

fn collect(directory: &Path, depth: u8, apps: &mut BTreeMap<String, Application>) {
    let Ok(entries) = std::fs::read_dir(directory) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().is_some_and(|ext| ext == "app") && path.is_dir() {
            let Some(name) = path.file_stem().and_then(|name| name.to_str()) else {
                continue;
            };
            let item = Application {
                name: name.to_owned(),
                path: path.to_string_lossy().into_owned(),
            };
            apps.entry(name.to_lowercase()).or_insert(item);
        } else if depth > 0 && entry.file_type().is_ok_and(|kind| kind.is_dir()) {
            collect(&path, depth - 1, apps);
        }
    }
}

#[tauri::command]
pub(crate) async fn list_start_menu_apps(
    window: tauri::WebviewWindow,
) -> Result<Vec<Application>, String> {
    if window.label() != "launcher-search" {
        return Err("アプリ検索から実行してください。".into());
    }
    tauri::async_runtime::spawn_blocking(|| {
        let mut apps = BTreeMap::new();
        if let Some(home) = std::env::var_os("HOME") {
            collect(&PathBuf::from(home).join("Applications"), 1, &mut apps);
        }
        collect(Path::new("/Applications"), 2, &mut apps);
        collect(Path::new("/System/Applications"), 2, &mut apps);
        apps.into_values().collect()
    })
    .await
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub(crate) async fn open_task_view(window: tauri::WebviewWindow) -> Result<(), String> {
    if !window.label().starts_with("dock-") {
        return Err("ドックから実行してください。".into());
    }
    tauri::async_runtime::spawn_blocking(|| open("/System/Applications/Mission Control.app"))
        .await
        .map_err(|error| error.to_string())?
}

/// Regular AppKit apps are the ones users can switch to from the Dock.
#[tauri::command]
pub(crate) async fn list_running_apps(
    window: tauri::WebviewWindow,
) -> Result<Vec<Application>, String> {
    use objc2_app_kit::{NSApplicationActivationPolicy, NSRunningApplication, NSWorkspace};

    if !window.label().starts_with("dock-") {
        return Err("ドックから実行してください。".into());
    }
    let (reply, result) = tokio::sync::oneshot::channel();
    window
        .run_on_main_thread(move || {
            let mut apps = BTreeMap::new();
            let our_app = NSRunningApplication::currentApplication();
            for application in NSWorkspace::sharedWorkspace().runningApplications() {
                if application.activationPolicy() != NSApplicationActivationPolicy::Regular
                    || *application == *our_app
                {
                    continue;
                }
                let (Some(name), Some(path)) = (
                    application.localizedName(),
                    application.bundleURL().and_then(|url| url.path()),
                ) else {
                    continue;
                };
                let path = PathBuf::from(path.to_string()).canonicalize()
                    .map(|path| path.to_string_lossy().into_owned())
                    .unwrap_or_else(|_| path.to_string());
                if Path::new(&path).extension().is_some_and(|ext| ext == "app") {
                    apps.entry(path).or_insert_with(|| name.to_string());
                }
            }
            let _ = reply.send(
                apps.into_iter()
                    .map(|(path, name)| Application { path, name })
                    .collect(),
            );
        })
        .map_err(|error| error.to_string())?;
    result.await.map_err(|error| error.to_string())
}

#[tauri::command]
pub(crate) async fn get_app_icon(
    window: tauri::WebviewWindow,
    path: String,
) -> Result<Option<String>, String> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSWorkspace};
    use objc2_foundation::{NSDictionary, NSString};

    if !window.label().starts_with("dock-")
        || !Path::new(&path).is_absolute()
        || !Path::new(&path).extension().is_some_and(|ext| ext == "app")
        || !Path::new(&path).is_dir()
    {
        return Ok(None);
    }
    let (reply, result) = tokio::sync::oneshot::channel();
    window
        .run_on_main_thread(move || {
            let icon = NSWorkspace::sharedWorkspace().iconForFile(&NSString::from_str(&path));
            let bitmap = icon.representations().into_iter()
                .filter_map(|representation| representation.downcast::<NSBitmapImageRep>().ok())
                .min_by_key(|image| {
                    let pixels = image.pixelsWide().min(image.pixelsHigh());
                    if pixels >= 256 { (0, pixels) } else { (1, -pixels) }
                })
                .or_else(|| icon.TIFFRepresentation()
                    .and_then(|source| NSBitmapImageRep::imageRepWithData(&source)));
            let png = bitmap.and_then(|image| {
                    // An empty properties dictionary uses the standard PNG encoding options.
                    unsafe {
                        image.representationUsingType_properties(
                            NSBitmapImageFileType::PNG,
                            &NSDictionary::new(),
                        )
                    }
                });
            let _ =
                reply.send(png.map(|data| {
                    format!("data:image/png;base64,{}", STANDARD.encode(data.to_vec()))
                }));
        })
        .map_err(|error| error.to_string())?;
    result.await.map_err(|error| error.to_string())
}

#[tauri::command]
pub(crate) async fn open_system_settings(
    window: tauri::WebviewWindow,
    panel: String,
) -> Result<(), String> {
    if !window.label().starts_with("dock-") {
        return Err("ドックから実行してください。".into());
    }
    let pane = match panel.as_str() {
        "network-wifi" => "com.apple.wifi-settings-extension",
        "bluetooth" => "com.apple.BluetoothSettings",
        "keyboard" => "com.apple.Keyboard-Settings.extension",
        "display" => "com.apple.Displays-Settings.extension",
        "sound" => "com.apple.Sound-Settings.extension",
        _ => return Err("対応していないシステム設定です。".into()),
    };
    tauri::async_runtime::spawn_blocking(move || {
        open(&format!("x-apple.systempreferences:{pane}"))
            .or_else(|_| open("/System/Applications/System Settings.app"))
    })
    .await
    .map_err(|error| error.to_string())?
}
