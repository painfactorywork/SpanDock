use base64::{engine::general_purpose::STANDARD, Engine};
use gio::prelude::*;
use gtk::prelude::IconThemeExt;
use serde::Serialize;
use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::process::Command;

const DESKTOP_PREFIX: &str = "desktop:";

#[derive(Serialize)]
pub(crate) struct DropboxStatus {
    status: String,
    files: Vec<String>,
    checked: Option<usize>,
    partial: bool,
}

fn dropbox_folder() -> Option<PathBuf> {
    let home = PathBuf::from(std::env::var_os("HOME")?);
    let info = std::fs::read(home.join(".dropbox/info.json"))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok());
    let configured = info.and_then(|info| {
        ["personal", "business"].into_iter().find_map(|account| {
            info[account]["path"]
                .as_str()
                .map(PathBuf::from)
                .filter(|path| path.is_absolute() && path.is_dir())
        })
    });
    let folder = configured.unwrap_or_else(|| home.join("Dropbox"));
    folder.is_dir().then_some(folder)
}

fn dropbox_cli(subcommand: &str, folder: Option<&Path>, paths: &[PathBuf]) -> Option<String> {
    let mut command = Command::new("/usr/bin/timeout");
    command.args(["--kill-after=1s", "3s", "dropbox", subcommand]);
    if !paths.is_empty() {
        command.arg("--").args(paths);
    }
    if let Some(folder) = folder {
        command.current_dir(folder);
    }
    let output = command.output().ok()?;
    let report = String::from_utf8_lossy(&output.stdout);
    (output.status.success() && !report.trim().is_empty()).then(|| report.trim_end().to_owned())
}

fn active_dropbox_files(root: &Path) -> Option<(Vec<String>, usize, bool)> {
    const MAX_FILES: usize = 80;
    const MAX_ENTRIES: usize = 180;
    let mut pending = VecDeque::from([PathBuf::new()]);
    let mut candidates = Vec::new();
    let mut visited = 0;
    let mut partial = false;
    while let Some(directory) = pending.pop_front() {
        let Ok(entries) = root.join(&directory).read_dir() else {
            partial = true;
            continue;
        };
        for entry in entries {
            if visited == MAX_ENTRIES || candidates.len() == MAX_FILES {
                partial = true;
                break;
            }
            visited += 1;
            let Ok(entry) = entry else {
                partial = true;
                continue;
            };
            let name = entry.file_name();
            if name == ".dropbox.cache" || name == ".dropbox" {
                continue;
            }
            if name.to_str().is_none_or(|name| name.contains(['\r', '\n'])) {
                partial = true;
                continue;
            }
            let path = directory.join(name);
            match entry.file_type() {
                Ok(kind) if kind.is_dir() => pending.push_back(path),
                Ok(kind) if kind.is_file() => candidates.push(path),
                _ => partial = true,
            }
        }
        if visited == MAX_ENTRIES || candidates.len() == MAX_FILES {
            partial |= !pending.is_empty();
            break;
        }
    }
    if candidates.is_empty() {
        return Some((Vec::new(), 0, partial));
    }
    let report = dropbox_cli("filestatus", Some(root), &candidates)?;
    let statuses: HashMap<_, _> =
        report.lines().filter_map(|line| line.rsplit_once(':')).collect();
    let mut checked = 0;
    let files = candidates
        .iter()
        .filter_map(|path| {
            let name = path.to_str()?;
            let state = statuses.get(name)?.trim();
            checked += 1;
            matches!(state, "syncing" | "uploading" | "downloading").then(|| name.to_owned())
        })
        .collect();
    (checked > 0).then_some((files, checked, partial || checked < candidates.len()))
}

#[tauri::command]
pub(crate) async fn linux_dropbox_status(window: tauri::WebviewWindow) -> Result<DropboxStatus, String> {
    if window.label() != "cloud-drive" {
        return Err("クラウド詳細から実行してください".into());
    }
    tauri::async_runtime::spawn_blocking(|| {
        let folder = dropbox_folder();
        let status = dropbox_cli("status", folder.as_deref(), &[])
            .ok_or("Dropbox CLI の同期情報を取得できません")?;
        let lower = status.to_lowercase();
        let active = !lower.contains("paused")
            && !lower.contains("一時停止")
            && (lower
                .split(|character: char| !character.is_ascii_alphabetic())
                .any(|word| matches!(word, "syncing" | "uploading" | "downloading"))
                || ["同期中", "アップロード中", "ダウンロード中"]
                    .iter()
                    .any(|word| lower.contains(word)));
        let (files, checked, partial) = if active {
            folder
                .as_deref()
                .and_then(active_dropbox_files)
                .map(|(files, checked, partial)| (files, Some(checked), partial))
                .unwrap_or_default()
        } else {
            (Vec::new(), None, false)
        };
        Ok(DropboxStatus { status, files, checked, partial })
    })
    .await
    .map_err(|error| error.to_string())?
}

#[derive(Serialize)]
pub(crate) struct DesktopEntry {
    name: String,
    path: String,
}

#[tauri::command]
pub(crate) async fn list_start_menu_apps(
    window: tauri::WebviewWindow,
) -> Result<Vec<DesktopEntry>, String> {
    if window.label() != "launcher-search" {
        return Err("検索画面から実行してください".into());
    }
    tauri::async_runtime::spawn_blocking(|| {
        let mut entries: Vec<_> = gio::AppInfo::all()
            .into_iter()
            .filter(|app| app.should_show())
            .filter_map(|app| {
                Some(DesktopEntry {
                    name: app.display_name().into(),
                    path: format!("{DESKTOP_PREFIX}{}", app.id()?),
                })
            })
            .collect();
        entries.sort_by_cached_key(|entry| entry.name.to_lowercase());
        entries
    })
    .await
    .map_err(|error| error.to_string())
}

pub(crate) fn launch(target: &str) -> Result<(), String> {
    if let Some(id) = target.strip_prefix(DESKTOP_PREFIX) {
        let entry = gio::DesktopAppInfo::new(id).ok_or("アプリが見つかりません")?;
        return entry
            .launch(&[], None::<&gio::AppLaunchContext>)
            .map_err(|error| error.to_string());
    }
    let mut command = if let Some(page) = target.strip_prefix("ms-settings:") {
        let panel = match page {
            "network-wifi" => "wifi",
            "bluetooth" | "display" | "sound" | "notifications" | "about" => page,
            "dateandtime" => "datetime",
            "regionlanguage" => "region",
            "batterysaver" => "power",
            "appsfeatures" => "applications",
            "typing" => "keyboard",
            _ => return Err("この設定はUbuntuの設定画面から開いてください".into()),
        };
        let mut settings = Command::new("gnome-control-center");
        settings.arg(panel);
        settings
    } else if target == "."
        || target == "shell:MyComputerFolder"
        || target.starts_with('/')
        || target.starts_with("https://")
        || target.starts_with("http://")
    {
        let mut open = Command::new("xdg-open");
        if target == "." || target == "shell:MyComputerFolder" {
            open.arg(std::env::var_os("HOME").ok_or("ホームフォルダーが見つかりません")?);
        } else {
            open.arg(target);
        }
        open
    } else {
        Command::new(target)
    };
    let mut child = command.spawn().map_err(|error| error.to_string())?;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

#[tauri::command]
pub(crate) async fn get_app_icon(
    window: tauri::WebviewWindow,
    path: String,
) -> Result<Option<String>, String> {
    let (sender, receiver) = tokio::sync::oneshot::channel();
    window
        .run_on_main_thread(move || {
            let png = (|| {
                let icon = if let Some(id) = path.strip_prefix(DESKTOP_PREFIX) {
                    gio::DesktopAppInfo::new(id)?.icon()?
                } else {
                    let path = std::path::Path::new(&path);
                    let name = path.file_name()?;
                    gio::AppInfo::all()
                        .into_iter()
                        .find(|entry| entry.executable().file_name() == Some(name))?
                        .icon()?
                };
                let info = gtk::IconTheme::default()?.lookup_by_gicon(
                    &icon,
                    128,
                    gtk::IconLookupFlags::FORCE_SIZE,
                )?;
                info.load_icon().ok()?.save_to_bufferv("png", &[]).ok()
            })();
            let _ = sender
                .send(png.map(|bytes| format!("data:image/png;base64,{}", STANDARD.encode(bytes))));
        })
        .map_err(|error| error.to_string())?;
    receiver.await.map_err(|error| error.to_string())
}
