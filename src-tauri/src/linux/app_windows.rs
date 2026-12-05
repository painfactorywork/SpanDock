use gio::prelude::*;
use serde::Serialize;
use std::{
    collections::{BTreeMap, HashSet},
    path::Path,
    process::Command,
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::WebviewWindow;

#[derive(Clone, Serialize)]
struct AppWindow {
    id: u32,
    title: String,
    process: String,
    app_id: String,
    #[serde(skip)]
    geometry: [i32; 4],
    #[serde(skip)]
    class: String,
}

#[derive(Serialize)]
pub struct AppWindows {
    path: String,
    windows: Vec<AppWindow>,
    extra: bool,
    name: String,
}

static WINDOWS: Mutex<Option<(Instant, Vec<AppWindow>)>> = Mutex::new(None);

fn wmctrl(args: &[&str]) -> Result<String, String> {
    if std::env::var_os("XDG_SESSION_TYPE").as_deref() == Some(std::ffi::OsStr::new("wayland")) {
        return Err("実行中のアプリ一覧にはX11セッションが必要です".into());
    }
    let output = Command::new("wmctrl")
        .env("LC_ALL", "C")
        .args(args)
        .output()
        .map_err(|error| format!("X11のウィンドウ操作を使用できません: {error}"))?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_owned());
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

fn basename(path: &str) -> &str {
    Path::new(path)
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or(path)
}

fn parse_window(line: &str) -> Option<AppWindow> {
    let mut columns = line.split_whitespace();
    let id = u32::from_str_radix(columns.next()?.strip_prefix("0x")?, 16).ok()?;
    let desktop = columns.next()?.parse::<i32>().ok()?;
    let pid = columns.next()?.parse::<u32>().ok()?;
    let geometry = [
        columns.next()?.parse().ok()?,
        columns.next()?.parse().ok()?,
        columns.next()?.parse().ok()?,
        columns.next()?.parse().ok()?,
    ];
    let class = columns
        .next()?
        .split_once('.')
        .map(|(_, class)| class)?
        .to_owned();
    columns.next()?; // Client hostname.
    let title = columns.collect::<Vec<_>>().join(" ");
    if desktop < 0 || pid == std::process::id() || title.is_empty() || class.is_empty() {
        return None;
    }
    let process = std::fs::read_link(format!("/proc/{pid}/exe"))
        .ok()
        .and_then(|path| path.into_os_string().into_string().ok())
        .unwrap_or_default();
    Some(AppWindow {
        id,
        title,
        process,
        app_id: String::new(),
        geometry,
        class,
    })
}

fn snapshot(fresh: bool) -> Result<Vec<AppWindow>, String> {
    let mut cache = WINDOWS.lock().map_err(|error| error.to_string())?;
    if !fresh {
        if let Some((time, windows)) = cache.as_ref() {
            if time.elapsed() < Duration::from_millis(750) {
                return Ok(windows.clone());
            }
        }
    }
    let mut windows: Vec<_> = wmctrl(&["-u", "-lGpx"])?
        .lines()
        .filter_map(parse_window)
        .collect();
    let entries: Vec<_> = gio::AppInfo::all()
        .into_iter()
        .filter_map(|app| app.downcast::<gio::DesktopAppInfo>().ok())
        .collect();
    for window in &mut windows {
        let entry = entries
            .iter()
            .find(|entry| {
                entry
                    .startup_wm_class()
                    .is_some_and(|class| class.eq_ignore_ascii_case(&window.class))
            })
            .or_else(|| {
                entries.iter().find(|entry| {
                    entry.id().is_some_and(|id| {
                        id.trim_end_matches(".desktop")
                            .eq_ignore_ascii_case(&window.class)
                    })
                })
            })
            .or_else(|| {
                entries.iter().find(|entry| {
                    !window.process.is_empty()
                        && entry.executable().file_name() == Path::new(&window.process).file_name()
                })
            });
        if let Some(id) = entry.and_then(|entry| entry.id()) {
            window.app_id = id.into();
        }
    }
    *cache = Some((Instant::now(), windows.clone()));
    Ok(windows)
}

fn matches_app(window: &AppWindow, path: &str) -> bool {
    if let Some(id) = path.strip_prefix("desktop:") {
        return window.app_id == id;
    }
    if path.starts_with('/') {
        return window.process == path;
    }
    !path.is_empty()
        && (basename(&window.process) == path || window.class.eq_ignore_ascii_case(path))
}

fn area(w: [i32; 4], monitor: [i32; 4]) -> i64 {
    let [x, y, width, height] = w.map(i64::from);
    let [mx, my, mw, mh] = monitor.map(i64::from);
    ((x + width).min(mx + mw) - x.max(mx)).max(0) * ((y + height).min(my + mh) - y.max(my)).max(0)
}

#[tauri::command]
pub async fn list_app_windows(
    window: WebviewWindow,
    paths: Vec<String>,
    current_monitor_only: Option<bool>,
) -> Result<Vec<AppWindows>, String> {
    if !window.label().starts_with("dock-") {
        return Err("ドックから実行してください".into());
    }
    let monitors = if current_monitor_only.unwrap_or(false) {
        let current = window
            .current_monitor()
            .map_err(|error| error.to_string())?
            .ok_or("画面を取得できません")?;
        let rect = |monitor: &tauri::Monitor| {
            [
                monitor.position().x,
                monitor.position().y,
                monitor.size().width as i32,
                monitor.size().height as i32,
            ]
        };
        Some((
            rect(&current),
            window
                .available_monitors()
                .map_err(|error| error.to_string())?
                .iter()
                .map(rect)
                .collect::<Vec<_>>(),
        ))
    } else {
        None
    };
    tauri::async_runtime::spawn_blocking(move || {
        let windows: Vec<_> = snapshot(false)?
            .into_iter()
            .filter(|item| {
                monitors.as_ref().map_or(true, |(current, all)| {
                    all.iter()
                        .max_by_key(|monitor| area(item.geometry, **monitor))
                        .is_some_and(|monitor| {
                            monitor == current && area(item.geometry, *monitor) > 0
                        })
                })
            })
            .collect();
        let mut used = HashSet::new();
        let mut groups: Vec<_> = paths
            .into_iter()
            .map(|path| {
                let windows = windows
                    .iter()
                    .filter(|item| matches_app(item, &path) && used.insert(item.id))
                    .cloned()
                    .collect();
                AppWindows {
                    path,
                    windows,
                    extra: false,
                    name: String::new(),
                }
            })
            .collect();
        let mut extra = BTreeMap::<String, Vec<AppWindow>>::new();
        for item in windows.into_iter().filter(|item| !used.contains(&item.id)) {
            let path = if !item.app_id.is_empty() {
                format!("desktop:{}", item.app_id)
            } else if !item.process.is_empty() {
                item.process.clone()
            } else {
                format!("window-class:{}", item.class)
            };
            extra.entry(path).or_default().push(item);
        }
        groups.extend(extra.into_iter().map(|(path, windows)| {
            let name = gio::DesktopAppInfo::new(&windows[0].app_id)
                .map(|entry| entry.display_name().into())
                .unwrap_or_else(|| windows[0].class.clone());
            AppWindows {
                path,
                windows,
                extra: true,
                name,
            }
        }));
        Ok(groups)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn activate_app_window(window: WebviewWindow, id: u32) -> Result<(), String> {
    if !window.label().starts_with("dock-") {
        return Err("ドックから実行してください".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        if !snapshot(true)?.iter().any(|window| window.id == id) {
            return Err("ウィンドウは終了しています".into());
        }
        wmctrl(&["-ia", &format!("0x{id:x}")]).map(|_| ())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn close_app_windows(window: WebviewWindow, path: String) -> Result<(), String> {
    if !window.label().starts_with("dock-") {
        return Err("ドックから実行してください".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        for item in snapshot(true)?.into_iter().filter(|item| {
            matches_app(item, &path)
                || path
                    .strip_prefix("window-class:")
                    .is_some_and(|class| class == item.class)
        }) {
            wmctrl(&["-ic", &format!("0x{:x}", item.id)])?;
        }
        Ok(())
    })
    .await
    .map_err(|error| error.to_string())?
}
