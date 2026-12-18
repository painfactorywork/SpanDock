// Prevents an extra console window on Windows in release.
#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]

use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::Instant;

use serde::{Deserialize, Serialize};
use sysinfo::{Networks, System};
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIconBuilder,
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, Runtime, State, WebviewUrl,
    WebviewWindowBuilder,
};

#[cfg(windows)]
mod appbar;
#[cfg(windows)]
mod repair;
#[cfg(windows)]
mod dock_region;
#[cfg(target_os = "linux")]
#[path = "linux/dock_region.rs"]
mod dock_region;
#[cfg(target_os = "linux")]
mod linux_apps;
#[cfg(target_os = "macos")]
mod macos_apps;
#[cfg(target_os = "macos")]
#[path="macos/integration.rs"]
mod mac_integration;
#[cfg(target_os = "macos")]
#[path = "macos/dock_region.rs"]
mod dock_region;
#[cfg(target_os = "macos")]
#[path = "macos/native_dock.rs"]
mod native_dock;
#[cfg(target_os = "macos")]
#[path = "macos/quick_controls.rs"]
mod macos_controls;
#[cfg(windows)]
mod catalog_widgets;
#[cfg(windows)]
mod system_tray;
#[cfg(windows)]
mod native_widgets;
#[cfg(windows)]
mod taskbar;
#[cfg(windows)]
mod app_icons;
mod updates;
mod video_titles;
mod video_sizes;
mod ai_usage;
mod usage_integration;
#[cfg(windows)]
mod settings_export;
#[cfg(target_os = "linux")]
#[path = "linux/settings_export.rs"]
mod settings_export;
mod widget_popup;
mod notifications;
#[cfg(windows)]
mod wifi;
mod x_oauth;
#[cfg(windows)]
mod system_media;
#[cfg(any(windows, target_os = "macos"))]
mod process_monitor;
#[cfg(any(target_os = "linux", target_os = "macos"))]
#[path="linux/web_music.rs"]
mod system_media;
mod prompts;
#[cfg(windows)]
mod app_windows;
#[cfg(target_os = "linux")]
#[path = "linux/app_windows.rs"]
mod app_windows;
#[cfg(target_os = "linux")]
#[path = "linux/audio.rs"]
mod linux_audio;
#[cfg(target_os = "linux")]
#[path = "linux/wifi.rs"]
mod linux_radios;
#[cfg(windows)]
mod previews;

/// All user-adjustable settings, persisted to a JSON file so they survive
/// restarts. `edge`/`align` position the dock; the rest are geometry & look.
#[derive(Serialize, Deserialize, Clone)]
struct CenterPin {
    widget: String,
    control: Option<String>,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(default)]
struct Settings {
    hidden_widgets: Vec<String>,
    enabled_extras: Vec<String>,
    hide_taskbar: bool,
    video_gpu: String,
    #[cfg(target_os = "macos")]
    hide_macos_dock: bool,
    reserve_dock_space: bool,
    widget_order: Vec<String>,
    widget_display: std::collections::HashMap<String, String>,
    height: u32,     // dock thickness (logical px)
    margin: u32,     // distance from the screen edge (logical px)
    width_pct: u32,  // 40..100 (% of monitor width)
    corner_radius: Option<u32>, // None uses the selected surface's corners
    center_widget: Option<String>,
    center_control: Option<String>,
    center_pins: Vec<CenterPin>,
    gap: u32,        // spacing between widgets (px)
    padding_top: u32,
    padding_bottom: u32,
    padding_left: u32,
    padding_right: u32,
    #[serde(deserialize_with = "deserialize_icon_size")]
    icon_size: u32,  // launcher icon button size (px)
    tray_icon_size: u32, // system tray icon size (px)
    secondary_tray_mode: String,
    tray_visible_icons: Vec<String>,
    secondary_display_mode: String,
    hover_magnify: bool,
    center_pin_magnify: bool,
    center_pin_scale: f64,
    hover_scale: f64,
    hover_range: u32,
    running_indicator: bool,
    show_running_apps: bool,
    window_previews: bool,
    preview_delay: u32,
    edge: String,    // "bottom" | "top"
    align: String,   // "center" | "left" | "right"
    accent: String,  // blue/purple/green/orange/pink/graphite
    surface: String, // black/white/glass/ios/midnight
    dock_opacity: u32,
    widget_surface: String,
    widget_opacity: u32,
    glass_tint: u32,
    glass_highlight: u32,
    icon_frame: String,
    widget_frames: bool,
    theme: String,   // "dark" | "light"
    clock: String,   // digital/analog/segment
    notify_sns: bool,
    notify_ai: bool,
    notify_ai_threshold: u32,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            hidden_widgets: Vec::new(),
            enabled_extras: Vec::new(),
            hide_taskbar: true,
            video_gpu: "auto".into(),
            #[cfg(target_os = "macos")]
            hide_macos_dock: false,
            widget_order: Vec::new(),
            widget_display: Default::default(),
            height: 56,
            margin: 0,
            width_pct: 100,
            corner_radius: None,
            center_widget: None,
            center_control: None,
            center_pins: Vec::new(),
            gap: 8,
            padding_top: 0,
            padding_bottom: 0,
            padding_left: 14,
            padding_right: 14,
            icon_size: 40,
            tray_icon_size: 18,
            secondary_tray_mode: "popup".into(),
            tray_visible_icons: Vec::new(),
            secondary_display_mode: "compact".into(),
            hover_magnify: true,
            center_pin_magnify: true,
            center_pin_scale: 1.6,
            hover_scale: 1.6,
            hover_range: 100,
            running_indicator: true,
            show_running_apps: true,
            window_previews: true,
            preview_delay: 450,
            edge: "bottom".into(),
            align: "center".into(),
            accent: "blue".into(),
            surface: "black".into(),
            dock_opacity: 100,
            widget_surface: "match".into(),
            widget_opacity: 25,
            reserve_dock_space: true,
            glass_tint: 14,
            glass_highlight: 45,
            icon_frame: "none".into(),
            widget_frames: true,
            theme: "dark".into(),
            clock: "digital".into(),
            notify_sns: true,
            notify_ai: true,
            notify_ai_threshold: 20,
        }
    }
}

#[cfg(not(target_os = "macos"))]
const STARTUP_MIGRATION_LAYOUT: &str = include_str!("../../migration-layout.json");
#[cfg(target_os = "macos")]
const STARTUP_MIGRATION_LAYOUT: &str = "{}";

fn deserialize_icon_size<'de, D: serde::Deserializer<'de>>(input: D) -> Result<u32, D::Error> {
    Ok(u32::deserialize(input)?.clamp(16, 160))
}

fn settings_path<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    let dir = app.path().app_config_dir().ok()?;
    Some(dir.join("settings.json"))
}

fn load_settings<R: Runtime>(app: &AppHandle<R>) -> Settings {
    if let Some(p) = settings_path(app) {
        if let Ok(txt) = std::fs::read_to_string(&p) {
            if let Ok(s) = serde_json::from_str::<Settings>(&txt) {
                return s;
            }
        }
    }
    let migration: serde_json::Value = serde_json::from_str(STARTUP_MIGRATION_LAYOUT).unwrap_or_default();
    let mut settings: Settings = serde_json::from_value(migration["settings"].clone()).unwrap_or_default();
    if let Some(layout) = migration.get("layout") {
        let full = layout["full_width"].as_bool().unwrap_or(true);
        if !full {
            if let (Some(width), Ok(Some(monitor))) = (layout["width_px"].as_f64(), app.primary_monitor()) {
                let logical = monitor.size().width as f64 / monitor.scale_factor();
                settings.width_pct = (width / logical * 100.0).round().clamp(30.0, 100.0) as u32;
            }
            settings.margin = 12 + layout["lift"].as_u64().unwrap_or(0).min(108) as u32;
        }
    }
    settings
}

/// Import only supported local widget fields. Never bundle credentials or
/// read unrelated browser profiles. Existing DualDock values win in the UI.
#[tauri::command]
async fn lumabar_import() -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(read_lumabar_import).await.map_err(|e| e.to_string())
}

fn read_lumabar_import() -> serde_json::Value {
    let mut result: serde_json::Value = serde_json::from_str(STARTUP_MIGRATION_LAYOUT).unwrap_or_default();
    let mut sns = Vec::new();
    if let Some(roaming) = std::env::var_os("APPDATA") {
        let root = PathBuf::from(roaming).join("com.lumabar.dock");
        let read = |name: &str| -> serde_json::Value {
            std::fs::read_to_string(root.join(name)).ok()
                .and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
        };
        let x = read("x_auth.json");
        if let Some(username) = x["username"].as_str().filter(|s| !s.is_empty()) {
            let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis() as u64).unwrap_or_default();
            let valid = x["expires_at_ms"].as_u64().map(|expiry| expiry > now).unwrap_or(false);
            sns.push(serde_json::json!({"platform":"x", "id":username,
                "key":if valid { x["access_token"].as_str().unwrap_or("") } else { "" },
                "last_count":x["followers"], "requires_reauth":!valid,
                "expires_at_ms":x["expires_at_ms"], "imported":true}));
        }
        let social = read("social_config.json");
        let ig = &social["instagram"];
        if let Some(handle) = ig["handle"].as_str().filter(|s| !s.is_empty()) {
            let token = ig["token"].as_str().unwrap_or("");
            let compatible = token.starts_with("IG") || token.starts_with("EA");
            let auth_kind = if token.starts_with("EA") { "facebook_login" } else { "instagram_login" };
            sns.push(serde_json::json!({"platform":"instagram", "id":handle,
                "key":if compatible { token } else { "" }, "auth_kind":auth_kind,
                "requires_reauth":!compatible, "imported":true}));
        }
    }
    if !sns.is_empty() {
        result["storage"]["dd.sns"] = serde_json::Value::String(serde_json::to_string(&sns).unwrap_or_default());
    }
    result
}

fn save_settings<R: Runtime>(app: &AppHandle<R>, s: &Settings) -> Result<(), String> {
    let path = settings_path(app).ok_or("設定の保存先が見つかりません")?;
    if let Some(dir) = path.parent() { std::fs::create_dir_all(dir).map_err(|e| e.to_string())?; }
    let json = serde_json::to_string_pretty(s).map_err(|e| e.to_string())?;
    let temporary = path.with_extension("tmp");
    std::fs::write(&temporary, json).map_err(|e| e.to_string())?;
    std::fs::rename(temporary, path).map_err(|e| e.to_string())
}

/// Shared sampling state for CPU / memory / network rates.
struct Sampler {
    sys: System,
    nets: Networks,
    last: Instant,
    last_rx: u64,
    last_tx: u64,
    cached: Option<Stats>,
}

impl Sampler {
    fn new() -> Self {
        let mut sys = System::new();
        sys.refresh_memory();
        sys.refresh_cpu_usage();
        let nets = Networks::new_with_refreshed_list();
        let (rx, tx) = sum_net(&nets);
        Sampler {
            sys,
            nets,
            last: Instant::now(),
            last_rx: rx,
            last_tx: tx,
            cached: None,
        }
    }
}

fn sum_net(nets: &Networks) -> (u64, u64) {
    let mut rx = 0u64;
    let mut tx = 0u64;
    for (_name, data) in nets {
        rx = rx.saturating_add(data.total_received());
        tx = tx.saturating_add(data.total_transmitted());
    }
    (rx, tx)
}

#[derive(Clone, Copy, Serialize)]
struct Stats {
    cpu: f32,          // percent 0..100
    mem_used: u64,     // bytes
    mem_total: u64,    // bytes
    net_down: f64,     // bytes/sec
    net_up: f64,       // bytes/sec
    net_total_received: u64,
    net_total_sent: u64,
}

#[tauri::command]
async fn get_system_stats(app: AppHandle) -> Result<Stats, String> {
    tauri::async_runtime::spawn_blocking(move || sample_system(app.state::<Mutex<Option<Sampler>>>()))
        .await.map_err(|e| e.to_string())?
}

fn sample_system(state: tauri::State<'_, Mutex<Option<Sampler>>>) -> Result<Stats, String> {
    let mut guard = state.lock().map_err(|e| e.to_string())?;
    let s = guard.get_or_insert_with(Sampler::new);
    if let Some(stats) = s.cached {
        if s.last.elapsed() < std::time::Duration::from_millis(500) {
            return Ok(stats);
        }
    }

    s.sys.refresh_cpu_usage();
    s.sys.refresh_memory();
    let cpu = s.sys.global_cpu_usage();
    let mem_used = s.sys.used_memory();
    let mem_total = s.sys.total_memory();

    s.nets.refresh();
    let (rx, tx) = sum_net(&s.nets);
    let now = Instant::now();
    let dt = now.duration_since(s.last).as_secs_f64().max(0.001);
    let net_down = rx.saturating_sub(s.last_rx) as f64 / dt;
    let net_up = tx.saturating_sub(s.last_tx) as f64 / dt;
    s.last = now;
    s.last_rx = rx;
    s.last_tx = tx;

    let stats = Stats {
        cpu,
        mem_used,
        mem_total,
        net_down,
        net_up,
        net_total_received: rx,
        net_total_sent: tx,
    };
    s.cached = Some(stats);
    Ok(stats)
}

/// Generic HTTP GET used by the SNS and AI-monitor widgets.
///
/// Requests are made here (native side) rather than from the webview so that
/// cross-origin (CORS) restrictions don't block the social and status APIs.
/// Only the frontend's own configured endpoints are ever passed in.
#[tauri::command]
async fn http_get(url: String, bearer: Option<String>) -> Result<String, String> {
    static HTTP: OnceLock<reqwest::Client> = OnceLock::new();
    let client = HTTP.get_or_init(|| reqwest::Client::builder()
        .user_agent("DualDock/0.1")
        .timeout(std::time::Duration::from_secs(20))
        .pool_idle_timeout(std::time::Duration::from_secs(30))
        .build().expect("HTTP client"));
    let mut req = client.get(&url);
    if let Some(token) = bearer {
        if !token.is_empty() {
            req = req.bearer_auth(token);
        }
    }
    let resp = req.send().await.map_err(|e| {
        if e.is_timeout() { "NETWORK_TIMEOUT".to_string() }
        else if e.is_connect() { "NETWORK_CONNECT".to_string() }
        else { "NETWORK_REQUEST_FAILED".to_string() }
    })?;
    let status = resp.status();
    let body = resp.text().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        return Err(format!("HTTP {}: {}", status.as_u16(), body));
    }
    Ok(body)
}

#[derive(Serialize)]
struct DiskInfo {
    mount: String,
    total: u64,
    available: u64,
}

/// Free / total space for each mounted drive.
#[tauri::command]
async fn get_disks() -> Result<Vec<DiskInfo>, String> {
    tauri::async_runtime::spawn_blocking(read_disks).await.map_err(|e| e.to_string())
}

fn read_disks() -> Vec<DiskInfo> {
    let disks = sysinfo::Disks::new_with_refreshed_list();
    disks
        .list()
        .iter()
        .map(|d| DiskInfo {
            mount: d.mount_point().to_string_lossy().to_string(),
            total: d.total_space(),
            available: d.available_space(),
        })
        .collect()
}

/// Launch an application by command name or absolute path.
/// Example values: "notepad", "calc", "C:\\Path\\To\\App.exe".
#[tauri::command]
async fn launch_app(path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || launch_target(path)).await.map_err(|e|e.to_string())?
}

#[tauri::command]
async fn open_recycle_menu(window: tauri::WebviewWindow) -> Result<(), String> {
    let state=window.app_handle().state::<Mutex<Settings>>();
    let settings=state.lock().map_err(|error|error.to_string())?;
    let pinned=settings.center_pins.iter().any(|pin|pin.widget=="x-recycle-bin"&&pin.control.is_none())
        ||settings.center_pins.is_empty()&&settings.center_widget.as_deref()==Some("x-recycle-bin");
    drop(settings);
    widget_popup::show(window, vec![
        WidgetMenuEntry {id:"recycle-open".into(), label:"ゴミ箱を開く".into()},
        WidgetMenuEntry {id:"recycle-empty".into(), label:"ゴミ箱を空にする…".into()},
        WidgetMenuEntry {id:"recycle-mini-browser".into(), label:"ミニブラウザーでURLを開く…".into()},
        WidgetMenuEntry {id:"recycle-center-pin".into(), label:if pinned{"中央固定を解除"}else{"このウィジェットを中央に固定"}.into()},
    ])
}

#[derive(Deserialize, Serialize, Clone)]
struct WidgetMenuEntry { id: String, label: String }

#[tauri::command]
async fn open_ai_usage(window: tauri::WebviewWindow, x: f64, y: f64) -> Result<(), String> {
    widget_popup::show_data_panel(&window, (x, y), "ai-usage", "AI 使用量・残り枠", (740.0, 760.0), "ai-usage-opened")
}

#[tauri::command]
async fn open_widget_menu(window: tauri::WebviewWindow, items: Vec<WidgetMenuEntry>, x: Option<f64>, y: Option<f64>) -> Result<(), String> {
    widget_popup::show_anchored(window, items, x.zip(y))
}
fn launch_target(path: String) -> Result<(), String> {
    #[cfg(windows)]
    let path = app_icons::normalize_target(&path);
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("empty path".into());
    }
    #[cfg(target_os = "windows")]
    {
        use windows::{core::{w, PCWSTR}, Win32::{UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL}}};
        if trimmed == "dualdock:start" {
            use windows::Win32::{Foundation::{LPARAM,WPARAM},UI::WindowsAndMessaging::{FindWindowW,PostMessageW,WM_SYSCOMMAND,SC_TASKLIST}};
            let taskbar=unsafe {FindWindowW(w!("Shell_TrayWnd"),None)}.map_err(|_| "スタートメニューが見つかりません")?;
            unsafe {PostMessageW(Some(taskbar),WM_SYSCOMMAND,WPARAM(SC_TASKLIST as usize),LPARAM(0))}.map_err(|_| "スタートメニューを開けません")?;
            return Ok(());
        }
        let path: Vec<u16> = trimmed.encode_utf16().chain(std::iter::once(0)).collect();
        let result = unsafe { ShellExecuteW(None, w!("open"), PCWSTR(path.as_ptr()), None, None, SW_SHOWNORMAL) };
        if result.0 as isize <= 32 { return Err("アプリを開けませんでした。パスを確認してください。".into()); }
    }
    #[cfg(target_os = "linux")]
    linux_apps::launch(trimmed)?;
    #[cfg(target_os = "macos")]
    macos_apps::launch(trimmed)?;
    Ok(())
}

/// (Re)create one dock window per connected monitor.
#[tauri::command]
async fn reload_docks(app: AppHandle) -> Result<(), String> {
    spawn_docks(&app).map_err(|e| e.to_string())
}

/// Current settings (read by the dock pages and the settings panel).
#[tauri::command]
fn get_settings(state: State<'_, Mutex<Settings>>) -> Settings {
    state.lock().map(|g| g.clone()).unwrap_or_default()
}

/// Store + persist new settings and tell every dock page about them.
/// `respawn` re-creates the dock windows (needed when geometry changed).
#[tauri::command]
async fn apply_settings(
    app: AppHandle,
    state: State<'_, Mutex<Settings>>,
    settings: Settings,
    respawn: bool,
    preview: State<'_,DockSizePreview>,
) -> Result<(), String> {
    if std::env::args().any(|a| a == "--safe-mode") {
        return Err("診断モードでは設定を保存しません。通常起動後に変更してください。".into());
    }
    let resized={
        let mut current=state.lock().map_err(|error|error.to_string())?;
        let resized=size_changed(&current,&settings)
            ||current.reserve_dock_space!=settings.reserve_dock_space
            ||current.hide_taskbar!=settings.hide_taskbar;
        #[cfg(target_os = "macos")]
        if current.hide_macos_dock != settings.hide_macos_dock {
            native_dock::set_hidden(&app, settings.hide_macos_dock)?;
        }
        if let Err(error) = save_settings(&app, &settings) {
            #[cfg(target_os = "macos")]
            if current.hide_macos_dock != settings.hide_macos_dock {
                if let Err(restore_error) = native_dock::set_hidden(&app, current.hide_macos_dock) {
                    return Err(format!("{error}。標準Dockの設定を復元できませんでした。 {restore_error}"));
                }
            }
            return Err(error);
        }
        *current=settings.clone();
        resized
    };
    let was_previewing=preview.0.lock().map_err(|error|error.to_string())?.take().is_some();
    #[cfg(windows)]
    taskbar::set_hidden(settings.hide_taskbar)?;
    if respawn {
        spawn_docks(&app).map_err(|error|error.to_string())?;
    } else if resized||was_previewing {
        reposition_docks(&app,&settings,true).map_err(|error|error.to_string())?;
    }
    let _=app.emit("settings",settings);
    Ok(())
}

/// Open (or focus) the settings panel window.
#[tauri::command]
async fn open_settings(window: tauri::WebviewWindow, page: Option<String>, layout_id: Option<String>, widget_picker: Option<serde_json::Value>) -> Result<(), String> {
    let page = page.filter(|p| ["home","widgets","appearance","layout","general","search"].contains(&p.as_str())).unwrap_or_else(||"home".into());
    let layout = layout_id.and_then(|id| {
        let label = window.label().strip_prefix("dock-")?;
        let (_, index) = label.split_once('-')?;
        let index = index.parse::<usize>().ok()?;
        Some(serde_json::json!({ "key": format!("spandock.docks.v1.{index}"), "id": id }))
    });
    let picker = widget_picker.filter(|_| page == "widgets" && window.label().starts_with("dock-"));
    show_settings_page_for_layout(window.app_handle(), &page, layout, picker).map_err(|e| e.to_string())
}

#[tauri::command]
async fn move_dock_widget(window: tauri::WebviewWindow, state: State<'_, Mutex<Settings>>,
    id: String, display: String) -> Result<(), String> {
    if !window.label().starts_with("dock-") {
        return Err("ドックから移動してください。".into());
    }
    if std::env::args().any(|arg| arg == "--safe-mode") {
        return Err("診断モードでは設定を保存しません。".into());
    }
    let app = window.app_handle();
    let monitor_index = display.strip_prefix("monitor:").and_then(|index| index.parse::<usize>().ok());
    match display.as_str() {
        "primary" | "auto" => (),
        "both" => (),
        "secondary" | "secondary-left" => {
            if window.available_monitors().map_err(|error| error.to_string())?.len() < 2 {
                return Err("移動先のサブディスプレイが見つかりません。".into());
            }
        }
        _ if monitor_index.is_some() => {
            let screens = window.available_monitors().map_err(|error| error.to_string())?;
            if !monitor_index.is_some_and(|index| index < screens.len()) {
                return Err("移動先の画面が見つかりません。".into());
            }
        }
        _ => return Err("移動先を指定してください。".into()),
    }
    let updated = {
        let mut current = state.lock().map_err(|error| error.to_string())?;
        if monitor_index.is_some() && current.secondary_display_mode != "extend" {
            return Err("画面を指定して移動するには、延長表示に切り替えてください。".into());
        }
        let mut updated = current.clone();
        if display == "auto" {
            updated.widget_display.remove(&id);
        } else {
            updated.widget_display.insert(id, display);
        }
        save_settings(app, &updated)?;
        *current = updated.clone();
        updated
    };
    app.emit("settings", updated).map_err(|error| error.to_string())
}

#[derive(Clone, Copy)]
pub(crate) struct StackPanelRegion {
    height: f64,
    gap: f64,
}

impl StackPanelRegion {
    pub(crate) fn vertical_bounds(self, total: i32, idle: i32, at_top: bool, scale: f64) -> (i32, i32) {
        let gap = (self.gap * scale).round() as i32;
        let panel = (self.height * scale).ceil() as i32;
        let near = (idle + gap).clamp(0, total);
        let far = (near + panel).min(total);
        if at_top { (near, far) } else { (total - far, total - near) }
    }
}

#[cfg(not(target_os = "macos"))]
fn size_canvas_for_stack(
    window: &tauri::WebviewWindow,
    cfg: &Settings,
    stack_height: Option<f64>,
) -> Result<(), String> {
    let scale = window.scale_factor().map_err(|error| error.to_string())?;
    let size = window.outer_size().map_err(|error| error.to_string())?;
    let normal = (f64::from(dock_region::window_height(cfg)) * scale).round() as u32;
    if stack_height.is_none() && size.height <= normal {
        return Ok(());
    }
    let position = window.outer_position().map_err(|error| error.to_string())?;
    let monitor = window.current_monitor().map_err(|error| error.to_string())?;
    let available = monitor.map_or(u32::MAX, |monitor| {
        if cfg.edge == "top" {
            (monitor.position().y + monitor.size().height as i32 - position.y).max(1) as u32
        } else {
            (position.y + size.height as i32 - monitor.position().y).max(1) as u32
        }
    });
    let mut height = normal.min(available);
    if let Some(requested) = stack_height.filter(|value| value.is_finite() && *value > 0.0) {
        height = height.max(size.height).max((requested * scale).ceil() as u32).min(available);
    }
    if size.height != height {
        let y = if cfg.edge == "top" { position.y } else { position.y + size.height as i32 - height as i32 };
        #[cfg(windows)]
        dock_region::resize_stack_canvas(window, position.x, y, size.width, height)?;
        #[cfg(target_os = "linux")]
        {
            window.set_size(PhysicalSize::new(size.width, height)).map_err(|error| error.to_string())?;
            window.set_position(PhysicalPosition::new(position.x, y)).map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

#[tauri::command]
async fn set_dock_hover(window:tauri::WebviewWindow,state:State<'_,Mutex<Settings>>,preview:State<'_,DockSizePreview>,expanded:bool,launcher_left:Option<f64>,launcher_right:Option<f64>,center_pinned:Option<bool>,stack_open:Option<bool>,headroom:Option<f64>,stack_panel_height:Option<f64>,stack_panel_gap:Option<f64>)->Result<u32,String>{
    let mut cfg = state.lock().map_err(|error| error.to_string())?.clone();
    if let Some(live)=preview.0.lock().map_err(|error|error.to_string())?.as_ref(){cfg=live.clone();}
    let enabled = if center_pinned.unwrap_or(false) {
        cfg.hover_scale = cfg.center_pin_scale.clamp(1.0, 1.6);
        cfg.center_pin_magnify
    } else {
        cfg.hover_magnify
    };
    let bounds=launcher_left.zip(launcher_right).filter(|(left,right)|
        expanded&&(enabled||stack_open==Some(true))&&left.is_finite()&&right.is_finite()&&left<right);
    let stack_height = if stack_open == Some(true) && bounds.is_some() { headroom } else { None };
    #[cfg(not(target_os = "macos"))]
    size_canvas_for_stack(&window, &cfg, stack_height)?;
    let panel = stack_height.and(stack_panel_height)
        .filter(|height| height.is_finite() && (1.0..=8192.0).contains(height))
        .map(|height| StackPanelRegion {
            height,
            gap: stack_panel_gap.filter(|gap| gap.is_finite()).unwrap_or(0.0).clamp(0.0, 64.0),
        });
    dock_region::apply(&window, &cfg, bounds, headroom, panel)
}

// Popover size (logical px).
const PANEL_W: f64 = 440.0;
const PANEL_H: f64 = 560.0;

#[tauri::command]
async fn open_menu(window: tauri::WebviewWindow, x: Option<f64>, y: Option<f64>) -> Result<(), String> {
    show_popup_menu(&window, x.zip(y))
}

#[tauri::command]
fn set_dock_gap(app: AppHandle, state: State<'_, Mutex<Settings>>, gap: u32) -> Result<(), String> {
    if gap > 28 { return Err("間隔は 0〜28 px で指定してください。".into()); }
    if std::env::args().any(|arg| arg == "--safe-mode") { return Err("診断モードでは設定を保存しません。".into()); }
    let settings = {
        let mut settings = state.lock().map_err(|error| error.to_string())?;
        if settings.gap == gap { return Ok(()); }
        let mut next = settings.clone();
        next.gap = gap;
        save_settings(&app, &next)?;
        *settings = next.clone();
        next
    };
    app.emit("settings", settings).map_err(|error| error.to_string())
}

#[tauri::command]
fn quit_app(app: AppHandle, state: State<'_, Mutex<Settings>>) -> Result<(), String> {
    let mut settings = state.lock().map_err(|error| error.to_string())?;
    #[cfg(windows)]
    taskbar::restore_for_exit()?;
    settings.hide_taskbar = false;
    drop(settings);
    app.exit(0);
    Ok(())
}

const DOCK_MENU_SIZE: (f64, f64) = (468.0, 420.0);

fn dock_menu_window(app: &AppHandle) -> Result<tauri::WebviewWindow, String> {
    static CREATION:Mutex<()>=Mutex::new(());
    let _guard=CREATION.lock().unwrap_or_else(|e|e.into_inner());
    if let Some(window) = app.get_webview_window("menu") { return Ok(window); }
    widget_popup::begin_panel_load("menu")?;
    WebviewWindowBuilder::new(app,"menu",WebviewUrl::App("menu.html".into()))
        .title("SpanDock メニュー").inner_size(DOCK_MENU_SIZE.0, DOCK_MENU_SIZE.1).decorations(false).transparent(true)
        .background_color(tauri::window::Color(0,0,0,0))
        .always_on_top(true).skip_taskbar(true).resizable(false).shadow(false).visible(false).focused(false)
        .on_page_load(widget_popup::local_panel_loaded).build().map_err(|error|error.to_string())
}

fn show_popup_menu(owner: &tauri::WebviewWindow, anchor: Option<(f64, f64)>) -> Result<(), String> {
    let win = dock_menu_window(owner.app_handle())?;
    let (width, height) = DOCK_MENU_SIZE;
    widget_popup::place(owner,&win,anchor,width,height)?;
    widget_popup::reveal_local_panel(&win,Some(("dock-menu-opened",owner.label().into())),true)
}

fn window_trace(app:&AppHandle,message:&str) {
    use std::io::Write;
    if let Ok(dir)=app.path().app_config_dir(){let _=std::fs::create_dir_all(&dir);if let Ok(mut file)=std::fs::OpenOptions::new().create(true).append(true).open(dir.join("window-diagnostics.log")){let _=writeln!(file,"{message}");}}
}

fn set_screen_geometry(
    window: &tauri::WebviewWindow,
    position: PhysicalPosition<i32>,
    size: PhysicalSize<u32>,
    _target_scale: f64,
) -> tauri::Result<()> {
    #[cfg(target_os = "macos")]
    {
        // Passing physical coordinates makes Tao divide by the window's
        // current scale, which may belong to a different monitor.
        window.set_size(size.to_logical::<f64>(_target_scale))?;
        window.set_position(position.to_logical::<f64>(_target_scale))?;
    }
    #[cfg(not(target_os = "macos"))]
    {
        window.set_size(size)?;
        window.set_position(position)?;
    }
    Ok(())
}

/// Place the settings popover just above the dock, near the cursor.
fn place_popover(app: &AppHandle, win: &tauri::WebviewWindow, page: &str) {
    #[cfg(target_os = "macos")]
    let cursor = dock_region::desktop_cursor(app).ok();
    #[cfg(not(target_os = "macos"))]
    let cursor = app.cursor_position().ok();
    let mon = cursor
        .and_then(|c| app.monitor_from_point(c.x, c.y).ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten());
    let picker = page == "widgets";
    let _ = win.set_resizable(picker);
    if picker {
        if let Some(monitor) = &mon {
            let area = monitor.work_area();
            let scale = monitor.scale_factor();
            let margin = (18.0 * scale).round() as u32;
            let width = ((1180.0 * scale).round() as u32).min(area.size.width.saturating_sub(2 * margin)).max(1);
            let height = ((820.0 * scale).round() as u32).min(area.size.height.saturating_sub(2 * margin)).max(1);
            let x = area.position.x + (area.size.width.saturating_sub(width) / 2) as i32;
            let y = area.position.y + (area.size.height.saturating_sub(height) / 2) as i32;
            let _ = set_screen_geometry(win, PhysicalPosition::new(x, y), PhysicalSize::new(width, height), scale);
        } else {
            let _ = win.set_size(tauri::LogicalSize::new(1040.0, 720.0));
            let _ = win.center();
        }
        return;
    }

    let (scale, mx, my, mw, mh) = match &mon {
        Some(m) => {
            let p = m.position();
            let s = m.size();
            (m.scale_factor(), p.x, p.y, s.width as i32, s.height as i32)
        }
        None => (1.0, 0, 0, 1920, 1080),
    };

    let w_px = (PANEL_W * scale).round() as i32;
    let h_px = (PANEL_H * scale).round() as i32;
    let margin = (14.0 * scale).round() as i32;
    let cfg = app.state::<Mutex<Settings>>().lock().map(|s| s.clone()).unwrap_or_default();
    let dock_h = (cfg.height as f64 * scale).round() as i32;

    #[cfg(target_os = "macos")]
    let cursor = cursor.map(|point| point.to_physical::<f64>(scale));
    let cx = cursor.map(|c| c.x as i32).unwrap_or(mx + mw / 2);
    let mut x = cx - w_px / 2;
    if x < mx + margin {
        x = mx + margin;
    }
    if x + w_px > mx + mw - margin {
        x = mx + mw - margin - w_px;
    }
    let y = if cfg.edge == "top" {
        my + dock_h + margin + (cfg.margin as f64 * scale).round() as i32
    } else {
        my + mh - dock_h - h_px - margin - (cfg.margin as f64 * scale).round() as i32
    }.clamp(my + margin, (my + mh - h_px - margin).max(my + margin));

    let _ = set_screen_geometry(win, PhysicalPosition::new(x, y),
        PhysicalSize::new(w_px.max(1) as u32, h_px.max(1) as u32), scale);
}

fn show_settings_window(app: &AppHandle) -> tauri::Result<()> {
    show_settings_page(app, "home")
}

#[cfg(windows)]
fn reduce_webview_memory(win: &tauri::WebviewWindow) {
    let _ = win.with_webview(|webview| unsafe {
        use windows::core::Interface;
        use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW};
        if let Ok(core) = webview.controller().CoreWebView2() {
            if let Ok(memory) = core.cast::<ICoreWebView2_19>() {
                let _ = memory.SetMemoryUsageTargetLevel(COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW);
            }
        }
    });
}

fn show_settings_page(app: &AppHandle, page: &str) -> tauri::Result<()> {
    show_settings_page_for_layout(app, page, None, None)
}

fn show_settings_page_for_layout(app: &AppHandle, page: &str, layout: Option<serde_json::Value>, picker: Option<serde_json::Value>) -> tauri::Result<()> {
    window_trace(app,"settings enter");
    static SETTINGS_CREATION: Mutex<()> = Mutex::new(());
    let _creation = SETTINGS_CREATION.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(w) = app.get_webview_window("settings") {
        let _ = w.eval(&format!("navigate({}, {}, {})", serde_json::to_string(page).unwrap(), serde_json::json!(layout), serde_json::json!(picker)));
        place_popover(app, &w, page);
        let _ = widget_popup::reveal_local_panel(&w,None,true);
        return Ok(());
    }
    window_trace(app,"settings building");
    let _=widget_popup::begin_panel_load("settings");
    let win = WebviewWindowBuilder::new(app, "settings", WebviewUrl::App("settings.html".into()))
        .initialization_script(format!("window.__DD_LINUX = {}; window.__DD_MACOS = {};", cfg!(target_os = "linux"), cfg!(target_os = "macos")))
        .initialization_script(format!("window.__DD_SETTINGS_PAGE = {};",serde_json::to_string(page).unwrap()))
        .initialization_script(format!("window.__DD_SETTINGS_LAYOUT = {};", serde_json::json!(layout)))
        .initialization_script(format!("window.__DD_WIDGET_PICKER = {};", serde_json::json!(picker)))
        .disable_drag_drop_handler()
        .title("SpanDock 設定")
        .inner_size(PANEL_W, PANEL_H)
        .decorations(false)
        .transparent(true)
        .background_color(tauri::window::Color(0,0,0,0))
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .shadow(false)
        .visible(false)
        .focused(false)
        .on_page_load(widget_popup::local_panel_loaded)
        .build()?;
    window_trace(app,"settings built");
    place_popover(app, &win, page);

    // Keep settings open until the user closes it; initial focus transitions
    // must not immediately destroy a newly created WebView.
    let _ = widget_popup::reveal_local_panel(&win,None,true);
    Ok(())
}

/// Small tray menu (the full settings live in the settings panel).
fn build_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let widgets = MenuItem::with_id(app, "widgets", "ウィジェット…", true, None::<&str>)?;
    let appearance = MenuItem::with_id(app, "appearance", "外観…", true, None::<&str>)?;
    let layout = MenuItem::with_id(app, "layout", "サイズと位置…", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let settings = MenuItem::with_id(app, "search", "設定を検索…", true, None::<&str>)?;
    let reload = MenuItem::with_id(app, "reload", "ドックを再読み込み", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "SpanDock を終了", true, None::<&str>)?;
    Menu::with_items(app, &[&widgets, &appearance, &layout, &settings, &separator, &reload, &quit])
}

#[derive(Default)]
struct DockSizePreview(Mutex<Option<Settings>>);

fn size_changed(a:&Settings,b:&Settings)->bool {
    (a.height,a.width_pct,a.margin,a.padding_top,a.padding_bottom,a.icon_size)
        != (b.height,b.width_pct,b.margin,b.padding_top,b.padding_bottom,b.icon_size)
}

fn dock_bounds(cfg:&Settings,m:&tauri::Monitor)->(PhysicalPosition<i32>,PhysicalSize<u32>) {
    let width_pct = cfg.width_pct.clamp(20, 100) as f64;
    let scale = m.scale_factor();
    let pos = m.position();
    let size = m.size();
    let margin = (cfg.margin as f64*scale).round() as i32;
    // The macOS click-through region already limits input to the dock and stack.
    // Keep the canvas fixed so opening a stack does not move or resize its webview.
    #[cfg(target_os = "macos")]
    let h = size.height.saturating_sub(margin.max(0) as u32).max(1);
    #[cfg(not(target_os = "macos"))]
    let h = (f64::from(dock_region::window_height(cfg))*scale).round() as u32;
    #[cfg(target_os = "linux")]
    let h = h.min(size.height);
    let w = ((size.width as f64)*width_pct/100.0).round() as u32;
    let w = w.min(size.width).max(1);
    let free = size.width as i32-w as i32;
    let x = pos.x+match cfg.align.as_str() {
        "left" => margin.min(free),
        "right" => (free-margin).max(0),
        _ => free/2,
    };
    let y = if cfg.edge=="top" {pos.y+margin} else {pos.y+size.height as i32-h as i32-margin};
    (PhysicalPosition::new(x,y),PhysicalSize::new(w,h))
}

fn position_dock(win:&tauri::WebviewWindow,cfg:&Settings,m:&tauri::Monitor,reserve:bool)->tauri::Result<()> {
    let (position,dock_size)=dock_bounds(cfg,m);
    #[cfg(target_os = "macos")]
    set_screen_geometry(win, position, dock_size, m.scale_factor())?;
    #[cfg(not(target_os = "macos"))]
    {
        if win.outer_size()? != dock_size {win.set_size(dock_size)?;}
        if win.outer_position()? != position {win.set_position(position)?;}
    }
    dock_region::apply(win,cfg,None,None,None).map_err(std::io::Error::other)?;
    #[cfg(target_os = "linux")]
    if reserve && win.is_visible()? { dock_region::reserve_work_area(win,cfg)?; }
    #[cfg(windows)]
    if reserve && win.is_visible()? {
        let dock=win.clone();
        let pos=*m.position();
        let size=*m.size();
        let at_top=cfg.edge=="top";
        let boundary=if at_top {pos.y} else {pos.y+size.height as i32};
        let strip=(f64::from(dock_region::idle_height(cfg)+cfg.margin)*m.scale_factor()).round() as i32;
        let enabled=cfg.reserve_dock_space;
        let screen_edge=cfg.hide_taskbar;
        win.run_on_main_thread(move||{
            if !enabled {appbar::remove(&dock);}
            if !matches!(dock.is_visible(),Ok(true)) {return;}
            let mut desired=position;
            if enabled {
                if let Some(edge)=appbar::reserve(&dock,pos.x,pos.y,size.width as i32,size.height as i32,strip,at_top) {
                    if !screen_edge {desired.y+=edge-boundary;}
                } else {
                    window_trace(dock.app_handle(),"dock work-area reservation failed");
                }
            }
            let _=dock.set_position(desired);
        })?;
    }
    Ok(())
}

fn align_visible_dock_to_screen(win:&tauri::WebviewWindow,cfg:&Settings)->tauri::Result<()> {
    if win.is_visible()? {
        if let Some(monitor)=win.current_monitor()? {
            let (mut position, normal)=dock_bounds(cfg,&monitor);
            if cfg.edge != "top" {
                position.y += normal.height as i32 - win.outer_size()?.height as i32;
            }
            if win.outer_position()?!=position {
                win.set_position(position)?;
            }
        }
    }
    Ok(())
}

fn reserve_visible_dock(win:&tauri::WebviewWindow)->tauri::Result<()> {
    let cfg=win.app_handle().state::<Mutex<Settings>>().lock().unwrap_or_else(|error|error.into_inner()).clone();
    #[cfg(target_os = "linux")]
    dock_region::reserve_work_area(win,&cfg)?;
    #[cfg(windows)]
    if cfg.reserve_dock_space {
        if let Some(monitor)=win.current_monitor()? {
            position_dock(win,&cfg,&monitor,true)?;
        }
    }
    Ok(())
}

fn reposition_docks(app:&AppHandle,cfg:&Settings,reserve:bool)->tauri::Result<()> {
    for (label,win) in app.webview_windows(){
        if label.starts_with("dock-"){
            if let Some(monitor)=win.current_monitor()?{
                position_dock(&win,cfg,&monitor,reserve)?;
            }
        }
    }
    Ok(())
}

#[derive(Serialize)]
struct WidgetDropDisplay {
    display: String,
    screen_index: usize,
}

#[tauri::command]
fn widget_drop_display(window: tauri::WebviewWindow, state: State<'_, Mutex<Settings>>) -> Result<Option<WidgetDropDisplay>, String> {
    if !window.label().starts_with("dock-") { return Ok(None); }
    let app=window.app_handle();
    #[cfg(target_os = "macos")]
    let point=dock_region::desktop_cursor(app).map_err(|error|error.to_string())?;
    #[cfg(not(target_os = "macos"))]
    let point=app.cursor_position().map_err(|error|error.to_string())?;
    let cfg=state.lock().map_err(|error|error.to_string())?.clone();
    let primary=app.primary_monitor().map_err(|error|error.to_string())?;
    let source=window.current_monitor().map_err(|error|error.to_string())?;
    for (label,dock) in app.webview_windows() {
        if !label.starts_with("dock-")||label==window.label() { continue; }
        let Some(monitor)=dock.current_monitor().map_err(|error|error.to_string())? else { continue; };
        if source.as_ref().is_some_and(|source| source.position()==monitor.position()) { continue; }
        let pos=dock.inner_position().map_err(|error|error.to_string())?;
        let size=dock.inner_size().map_err(|error|error.to_string())?;
        #[cfg(target_os = "macos")]
        let point=point.to_physical::<f64>(monitor.scale_factor());
        let strip=f64::from(dock_region::idle_height(&cfg))*monitor.scale_factor();
        let height=f64::from(size.height);
        let top=f64::from(pos.y)+if cfg.edge=="top" {0.0} else {(height-strip).max(0.0)};
        if point.x>=f64::from(pos.x)&&point.x<f64::from(pos.x)+f64::from(size.width)
            &&point.y>=top&&point.y<top+strip {
            let screens = ordered_monitors(app).map_err(|error| error.to_string())?;
            let Some(screen_index)=screens.iter().position(|screen| screen.position()==monitor.position()) else {return Ok(None);};
            let display = if cfg.secondary_display_mode == "extend" {
                format!("monitor:{screen_index}")
            } else if primary.as_ref().is_some_and(|primary|primary.position()==monitor.position()) {
                "primary".into()
            } else if point.x < f64::from(pos.x)+f64::from(size.width)/2.0 {
                "secondary-left".into()
            } else { "secondary".into() };
            return Ok(Some(WidgetDropDisplay {display,screen_index}));
        }
    }
    Ok(None)
}

#[tauri::command]
fn preview_dock_size(window:tauri::WebviewWindow,state:State<'_,Mutex<Settings>>, preview:State<'_,DockSizePreview>,
    settings:Option<Settings>)->Result<(),String>{
    if window.label()!="settings"&&!window.label().starts_with("dock-"){return Err("設定画面またはドックから実行してください".into());}
    let app=window.app_handle();
    let saved=state.lock().map_err(|error|error.to_string())?.clone();
    let displayed=settings.clone().unwrap_or_else(|| saved.clone());
    let geometry_changed={
        let mut active=preview.0.lock().map_err(|error|error.to_string())?;
        let changed=size_changed(active.as_ref().unwrap_or(&saved),&displayed);
        *active=settings;
        changed
    };
    if geometry_changed {
        reposition_docks(app,&displayed,false).map_err(|error|error.to_string())?;
    }
    app.emit("dock-size-preview",displayed).map_err(|error|error.to_string())
}

fn ordered_monitors(app: &AppHandle) -> tauri::Result<Vec<tauri::Monitor>> {
    let mut monitors = app.available_monitors()?;
    #[cfg(target_os = "macos")]
    monitors.sort_by(|left,right| {
        let a=left.position().to_logical::<f64>(left.scale_factor());
        let b=right.position().to_logical::<f64>(right.scale_factor());
        a.x.total_cmp(&b.x).then_with(|| a.y.total_cmp(&b.y))
    });
    #[cfg(not(target_os = "macos"))]
    monitors.sort_by_key(|monitor| (monitor.position().x, monitor.position().y));
    Ok(monitors)
}

fn spawn_docks(app: &AppHandle) -> tauri::Result<()> {
    // UI events dispatch here on background threads. Serialize rebuilds.
    static REBUILD: Mutex<()> = Mutex::new(());
    static GENERATION: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let _guard = REBUILD.lock().unwrap_or_else(|e| e.into_inner());
    let monitors = ordered_monitors(app)?;
    if monitors.is_empty() {
        return Err(std::io::Error::other("No displays are ready for SpanDock").into());
    }
    let generation = GENERATION.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    // Close any existing docks first so monitor changes are picked up cleanly.
    let existing: Vec<String> = app
        .webview_windows()
        .keys()
        .filter(|k| k.starts_with("dock-")||k.starts_with("material-"))
        .cloned()
        .collect();
    for label in existing {
        widget_popup::forget_panel_load(&label);
        if let Some(w) = app.get_webview_window(&label) {
            #[cfg(windows)]
            appbar::remove(&w);
            let _ = w.destroy();
        }
    }

    let cfg = app
        .state::<Mutex<Settings>>()
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default();
    let dock_height = f64::from(dock_region::idle_height(&cfg));
    let primary = app.primary_monitor()?;
    let mut monitors = monitors;
    if cfg.secondary_display_mode == "primary-only" {
        let index = primary.as_ref()
            .and_then(|primary| monitors.iter().position(|monitor| monitor.position() == primary.position()))
            .unwrap_or(0);
        monitors = vec![monitors.swap_remove(index)];
    }
    let has_secondary = monitors.len() > 1;
    let screens = serde_json::Value::Array(monitors.iter().enumerate().map(|(i, monitor)| {
        serde_json::json!({
            "primary": primary.as_ref().map(|p| p.position() == monitor.position()).unwrap_or(i == 0),
            "width": f64::from(monitor.size().width) / monitor.scale_factor(),
            "height": f64::from(monitor.size().height) / monitor.scale_factor(),
        })
    }).collect());
    for (i, m) in monitors.iter().enumerate() {
        let is_primary = primary.as_ref().map(|p| p.position() == m.position()).unwrap_or(i == 0);
        let label = format!("dock-{generation}-{i}");
        let _=widget_popup::begin_panel_load(&label);
        let startup_settings = serde_json::to_string(&cfg).unwrap_or_else(|_| "null".into());
        let win = WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into()))
            .initialization_script(format!("window.__DD_LINUX = {}; window.__DD_MACOS = {};", cfg!(target_os = "linux"), cfg!(target_os = "macos")))
            .initialization_script(format!("window.__DD_INITIAL_SETTINGS = {startup_settings};"))
            .initialization_script(format!("window.__DD_SECONDARY_MONITOR = {}; window.__DD_SECONDARY = {}; window.__DD_SAFE_MODE = {}; window.__DD_HAS_SECONDARY_DOCK = {has_secondary}; window.__DD_DOCK_SCREENS = {screens}; window.__DD_DOCK_SCREEN_INDEX = {i}; window.__DD_DOCK_GENERATION = {generation};",
                !is_primary, !is_primary&&cfg.secondary_display_mode!="mirror"&&cfg.secondary_display_mode!="extend", std::env::args().any(|a|a=="--safe-mode")))
            .initialization_script(if std::env::args().any(|a|a=="--preview-test") {format!("window.__DD_TEST_APP = {};",serde_json::json!({"name":"Preview test","path":std::env::current_exe().unwrap().to_string_lossy()}))}else{String::new()})
            .disable_drag_drop_handler()
            .title("SpanDock")
            .initialization_script(widget_popup::CONTENT_READY_SCRIPT)
            .inner_size(dock_height, dock_height)
            .decorations(false)
            .transparent(true)
            .background_color(tauri::window::Color(0,0,0,0))
            .always_on_top(true)
            .skip_taskbar(true)
            .resizable(false)
            .shadow(false)
            .focused(false)
            .visible(false)
            .on_page_load(widget_popup::local_panel_loaded)
            .build()?;

        #[cfg(windows)]
        dock_region::remove_native_frame(&win).map_err(std::io::Error::other)?;
        position_dock(&win,&cfg,m,true)?;
        #[cfg(windows)]
        reduce_webview_memory(&win);
        let _=widget_popup::reveal_local_panel(&win,None,false);
    }
    Ok(())
}

fn main() {
    #[cfg(target_os = "linux")]
    if std::env::var_os("GDK_BACKEND").is_none() {
        std::env::set_var("GDK_BACKEND", "x11");
    }
    if usage_integration::helper_entry() { return; }
    // Apply the transparent WebView2 background before its first compositor frame.
    #[cfg(windows)]
    std::env::set_var("WEBVIEW2_DEFAULT_BACKGROUND_COLOR", "00000000");

    #[cfg(windows)]
    if std::env::args().nth(1).as_deref()==Some("--icon-check") {
        if let Some(directory)=std::env::args().nth(2){let _=app_icons::export_icon_check(std::path::Path::new(&directory));}return;
    }
    #[cfg(windows)]
    if std::env::args().nth(1).as_deref()==Some("--window-fixture"){previews::fixture_source(std::env::args().nth(2).and_then(|a|a.parse().ok()).unwrap_or(0));return;}
    #[cfg(windows)]
    if taskbar::watchdog_entry(){return;}
    #[cfg(windows)]
    let _instance_lock={
        use windows::{core::PCWSTR,Win32::Foundation::{HANDLE,CloseHandle,GetLastError}};
        #[link(name="kernel32")]
        unsafe extern "system" {fn CreateMutexW(attributes:*const std::ffi::c_void,owner:i32,name:PCWSTR)->HANDLE;}
        struct Instance(HANDLE);
        impl Drop for Instance{fn drop(&mut self){unsafe{let _=CloseHandle(self.0);}}}
        let name:Vec<u16>="Local\\DualDock.Singleton.20261118".encode_utf16().chain(Some(0)).collect();
        let handle=unsafe{CreateMutexW(std::ptr::null(),1,PCWSTR(name.as_ptr()))};
        if !handle.is_invalid()&&unsafe{GetLastError()}.0==183{unsafe{let _=CloseHandle(handle);}return;}
        if handle.is_invalid(){None}else{Some(Instance(handle))}
    };
    #[cfg(windows)]
    if let Err(error) = repair::ensure_runtime() {
        let _ = taskbar::set_hidden(false);
        repair::notify(&error);
        return;
    }
    let preview_test=std::env::args().any(|a|a=="--preview-test");
    let mut fixture=if preview_test {std::process::Command::new(std::env::current_exe().unwrap()).args(["--window-fixture",&std::process::id().to_string()]).spawn().ok()}else{None};
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec![]),
        ))
        .manage(Mutex::new(None::<Sampler>))
        .manage(DockSizePreview::default())
        .invoke_handler(tauri::generate_handler![
            get_system_stats,
            get_disks,
            #[cfg(windows)]
            catalog_widgets::get_nas_storage,
            #[cfg(windows)]
            catalog_widgets::discover_nas,
            #[cfg(windows)]
            catalog_widgets::open_ugreen_client,
            launch_app,
            open_recycle_menu,
            open_widget_menu,
            widget_popup::open_x_mini,
            widget_popup::content_panel_ready,
            widget_popup::open_mini_browser,
            widget_popup::open_music_player,
            widget_popup::open_gemini_usage,
            widget_popup::open_provider_usage,
            widget_popup::get_widget_menu,
            widget_popup::select_widget_menu,
            widget_popup::toggle_tray_popup,
            widget_popup::open_calendar,
            widget_popup::open_clock_popup,
            widget_popup::open_volume_popup,
            widget_popup::open_tool_widget,
            widget_popup::open_weather_panel,
            widget_popup::open_system_panel,
            widget_popup::open_sns_panel,
            notifications::show_dock_notification,
            notifications::open_dock_notifications,
            x_oauth::connect_x_oauth,
            x_oauth::copy_x_callback,
            x_oauth::submit_x_oauth_redirect,
            x_oauth::cancel_x_oauth,
            x_oauth::refresh_x_oauth,
            #[cfg(windows)]
            catalog_widgets::sample_screen_time,
            #[cfg(windows)]
            catalog_widgets::notification_availability,
            #[cfg(windows)]
            catalog_widgets::list_widget_files,
            #[cfg(windows)]
            catalog_widgets::set_widget_wallpaper,
            #[cfg(windows)]
            catalog_widgets::get_widget_feed,
            #[cfg(windows)]
            catalog_widgets::get_widget_service,
            #[cfg(windows)]
            system_media::get_top_processes,
            #[cfg(target_os = "macos")]
            process_monitor::get_top_processes,
            #[cfg(target_os = "macos")]
            macos_controls::get_audio_snapshot,
            #[cfg(target_os = "macos")]
            macos_controls::get_audio_mixer,
            #[cfg(target_os = "macos")]
            macos_controls::audio_control,
            #[cfg(target_os = "macos")]
            macos_controls::adjust_audio_volume,
            #[cfg(target_os = "macos")]
            macos_controls::set_output_volume,
            #[cfg(target_os = "macos")]
            macos_controls::get_radio_snapshot,
            #[cfg(target_os = "macos")]
            macos_controls::set_radio_enabled,
            #[cfg(target_os = "macos")]
            macos_controls::mac_input_sources,
            #[cfg(target_os = "macos")]
            macos_controls::list_wifi_networks,
            #[cfg(target_os = "macos")]
            macos_controls::connect_wifi_network,
            #[cfg(target_os = "macos")]
            macos_controls::get_bluetooth_devices,
            #[cfg(windows)]
            system_media::get_audio_snapshot,
            #[cfg(windows)]
            system_media::audio_control,
            #[cfg(windows)]
            system_media::adjust_audio_volume,
            #[cfg(windows)]
            system_media::set_output_volume,
            #[cfg(windows)]
            system_media::get_audio_mixer,
            #[cfg(windows)]
            system_media::set_stream_volume,
            #[cfg(target_os = "linux")]
            linux_audio::get_audio_snapshot,
            #[cfg(target_os = "linux")]
            linux_audio::audio_control,
            #[cfg(target_os = "linux")]
            linux_audio::adjust_audio_volume,
            #[cfg(target_os = "linux")]
            linux_audio::set_output_volume,
            #[cfg(target_os = "linux")]
            linux_audio::get_audio_mixer,
            #[cfg(target_os = "linux")]
            linux_audio::set_stream_volume,
            #[cfg(windows)]
            system_media::get_radio_snapshot,
            #[cfg(windows)]
            wifi::list_wifi_networks,
            #[cfg(windows)]
            wifi::connect_wifi_network,
            #[cfg(windows)]
            system_media::set_radio_enabled,
            #[cfg(target_os = "linux")]
            linux_radios::get_radio_snapshot,
            #[cfg(target_os = "linux")]
            linux_radios::set_radio_enabled,
            #[cfg(target_os = "linux")]
            linux_radios::list_wifi_networks,
            #[cfg(target_os = "linux")]
            linux_radios::connect_wifi_network,
            #[cfg(target_os = "linux")]
            linux_radios::get_bluetooth_devices,
            system_media::get_media_snapshot,
            system_media::media_control,
            #[cfg(windows)]
            system_media::get_bluetooth_devices,
            #[cfg(windows)]
            system_media::show_desktop,
            #[cfg(windows)]
            system_media::open_task_view,
            #[cfg(windows)]
            system_media::capture_full_screen,
            #[cfg(windows)]
            system_media::get_brightness,
            #[cfg(windows)]
            system_media::set_brightness,
            prompts::open_prompt,
            prompts::get_prompt_data,
            prompts::submit_prompt,
            open_ai_usage,
            ai_usage::get_ai_usage,
            updates::release_update,
            video_titles::video_titles,
            #[cfg(windows)]
            usage_integration::prepare_browser_usage,
            usage_integration::configure_claude_usage,
            #[cfg(any(windows, target_os = "linux"))]
            settings_export::save_settings_export,
            reload_docks,
            get_settings,
            apply_settings,
            open_settings,
            move_dock_widget,
            set_dock_hover,
            preview_dock_size,
            widget_drop_display,
            widget_popup::open_launcher_search,
            #[cfg(windows)]
            widget_popup::open_secondary_start,
            #[cfg(windows)]
            catalog_widgets::list_start_menu_apps,
            #[cfg(target_os = "linux")]
            linux_apps::list_start_menu_apps,
            #[cfg(target_os = "macos")]
            macos_apps::list_start_menu_apps,
            #[cfg(target_os = "macos")]
            mac_integration::mac_panel,
            #[cfg(target_os = "macos")]
            mac_integration::search_pc_files,
            #[cfg(target_os = "macos")]
            mac_integration::cancel_pc_search,
            #[cfg(target_os = "macos")]
            mac_integration::save_settings_export,
            #[cfg(target_os = "macos")]
            macos_apps::list_running_apps,
            #[cfg(target_os = "macos")]
            macos_controls::list_dock_apps,
            #[cfg(target_os = "macos")]
            macos_apps::get_app_icon,
            #[cfg(target_os = "macos")]
            macos_apps::open_system_settings,
            #[cfg(target_os = "macos")]
            macos_apps::open_task_view,
            #[cfg(windows)]
            catalog_widgets::search_pc_files,
            #[cfg(windows)]
            catalog_widgets::cancel_pc_search,
            #[cfg(windows)]
            catalog_widgets::cloud_drive_folders,
            #[cfg(windows)]
            catalog_widgets::cloud_drive_client,
            #[cfg(windows)]
            catalog_widgets::windows_dropbox_files,
            #[cfg(target_os = "linux")]
            linux_apps::linux_dropbox_status,
            widget_popup::open_cloud_drive_status,
            open_menu,
            set_dock_gap,
            quit_app,
            lumabar_import,
            #[cfg(windows)]
            system_tray::get_tray_icons,
            #[cfg(windows)]
            system_tray::set_tray_icon_visible,
            #[cfg(windows)]
            system_tray::toggle_tray_center_pin,
            #[cfg(windows)]
            system_tray::tray_action,
            #[cfg(windows)]
            native_widgets::get_native_snapshot,
            #[cfg(windows)]
            native_widgets::get_recycle_count,
            #[cfg(windows)]
            app_icons::get_app_icon,
            #[cfg(target_os = "linux")]
            linux_apps::get_app_icon,
            #[cfg(windows)]
            app_windows::list_taskbar_pins,
            #[cfg(any(windows, target_os = "linux"))]
            app_windows::list_app_windows,
            #[cfg(any(windows, target_os = "linux"))]
            app_windows::activate_app_window,
            #[cfg(any(windows, target_os = "linux"))]
            app_windows::close_app_windows,
            #[cfg(windows)]
            previews::show_app_previews,
            #[cfg(windows)]
            previews::hide_app_previews,
            http_get
        ])
        .on_menu_event(|app, event| match event.id.as_ref() {
            id if id.starts_with("widget-action|") => {
                let parts: Vec<_> = id.splitn(3, '|').collect();
                if parts.len() == 3 { let _ = app.emit_to(parts[1], "widget-menu-action", parts[2]); }
            }
            #[cfg(windows)]
            "recycle-open" | "recycle-empty" => {
                let app = app.clone();
                let empty = event.id.as_ref() == "recycle-empty";
                std::thread::spawn(move || {
                    let result = if empty {
                        native_widgets::empty_recycle_bin()
                    } else {
                        launch_target("shell:RecycleBinFolder".into())
                    };
                    let _ = app.emit("recycle-bin-changed", result.err());
                });
            }
            "widgets" | "appearance" | "layout" | "search" => {
                let app = app.clone();
                let page = event.id.as_ref().to_string();
                std::thread::spawn(move || { let _ = show_settings_page(&app, &page); });
            }
            "settings" => {
                let app = app.clone();
                std::thread::spawn(move || { let _ = show_settings_window(&app); });
            }
            "reload" => {
                let app = app.clone();
                std::thread::spawn(move || { let _ = spawn_docks(&app); });
            }
            "quit" => {
                #[cfg(windows)]
                for (label, w) in app.webview_windows() {
                    if label.starts_with("dock-") {
                        appbar::remove(&w);
                    }
                }
                app.exit(0);
            }
            _ => {}
        })
        .on_window_event(|window,event|{
            if matches!(event, tauri::WindowEvent::Destroyed) {
                widget_popup::forget_panel_load(window.label());
            }
            if window.label().starts_with("video-mini-") {
                match event {
                    tauri::WindowEvent::Resized(_) => video_sizes::remember(window, false),
                    tauri::WindowEvent::CloseRequested { .. } => video_sizes::remember(window, true),
                    _ => {}
                }
            }
            if window.label()=="prompt" {
                if let tauri::WindowEvent::CloseRequested{api,..}=event {api.prevent_close();prompts::cancel();let _=window.hide();}
            }
            if window.label().starts_with("music-mini-") {
                if let tauri::WindowEvent::CloseRequested{api,..}=event {
                    api.prevent_close();
                    let _=window.hide();
                }
            }
            if window.label().starts_with("dock-")&&matches!(event,tauri::WindowEvent::CloseRequested{..}) {
                #[cfg(windows)]let _=taskbar::set_hidden(false);
                window.app_handle().exit(0);
            }
        })
        .setup(|app| {
            let handle = app.handle().clone();

            #[cfg(target_os = "macos")]
            {
                app.set_activation_policy(tauri::ActivationPolicy::Accessory);
                dock_region::watch_pointer(handle.clone());
            }
            // Load persisted settings before any dock is created.
            let mut loaded = load_settings(&handle);
            if std::env::args().any(|a| a == "--safe-mode") {
                loaded.hide_taskbar = false;
                loaded.hover_magnify = false;
                loaded.center_pin_magnify = false;
                #[cfg(target_os = "linux")]
                { loaded.reserve_dock_space = false; }
                loaded.window_previews = false;
                loaded.running_indicator = false;
                loaded.show_running_apps = false;
                loaded.enabled_extras.clear();
                loaded.hidden_widgets = ["w-weather","w-sys","w-sns","w-ai","w-time-tools","w-todo","w-memo","w-disk","w-crypto","w-fx","w-world","w-pomo","w-github","w-cal","w-quick","w-tray"].iter().map(|s|s.to_string()).collect();
                if std::env::args().any(|a| a == "--widget-test") {
                    loaded.hidden_widgets.retain(|id| id != "w-ai");
                    loaded.enabled_extras = vec!["x-recycle-bin".into()];
                }
            }
            if std::env::args().any(|a|a=="--preview-test"){loaded.hide_taskbar=false;loaded.show_running_apps=false;loaded.hidden_widgets=["w-weather","w-sys","w-sns","w-ai","w-time-tools","w-todo","w-memo","w-disk","w-crypto","w-fx","w-world","w-pomo","w-github","w-cal","w-quick","w-tray"].iter().map(|s|s.to_string()).collect();loaded.enabled_extras.clear();}
            #[cfg(target_os = "linux")]
            {
                loaded.hide_taskbar = false;
                loaded.window_previews = false;
                if !loaded.hidden_widgets.iter().any(|value| value == "w-tray") {
                    loaded.hidden_widgets.push("w-tray".into());
                }
            }
            #[cfg(target_os = "macos")]
            {
                loaded.hide_taskbar = false;
                if std::env::args().any(|arg| arg == "--safe-mode" || arg == "--preview-test") {
                    loaded.hide_macos_dock = false;
                }
                loaded.reserve_dock_space = false;
                if !loaded.hidden_widgets.iter().any(|id| id == "w-tray") {
                    loaded.hidden_widgets.push("w-tray".into());
                }
            }
            app.manage(Mutex::new(loaded));
            #[cfg(windows)]
            {
                // Keep Explorer available until at least one dock has rendered.
                let monitor=handle.clone();
                std::thread::spawn(move||loop{
                    std::thread::sleep(std::time::Duration::from_secs(2));
                    let settings=monitor.state::<Mutex<Settings>>().lock().ok().map(|settings|settings.clone());
                    if let Some(settings)=&settings {
                        let visible=monitor.webview_windows().iter().any(|(label,w)| label.starts_with("dock-") && w.is_visible().unwrap_or(false));
                        let _ = taskbar::set_hidden(visible && settings.hide_taskbar);
                    }
                    let previewing=monitor.state::<DockSizePreview>().0.lock().map(|preview|preview.is_some()).unwrap_or(true);
                    for (label, window) in monitor.webview_windows() {
                        if !label.starts_with("dock-") {continue;}
                        if matches!(window.is_always_on_top(), Ok(false)) {
                            let _ = window.set_always_on_top(true);
                        }
                        if let Some(settings)=settings.as_ref().filter(|settings|settings.hide_taskbar&&!previewing) {
                            let _=align_visible_dock_to_screen(&window,settings);
                        }
                    }
                });
            }

            // Tray icon.
            let menu = build_menu(app.handle())?;
            let tray = TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("SpanDock")
                .menu(&menu)
                .show_menu_on_left_click(true)
                .build(app);
            #[cfg(any(windows, target_os = "macos"))]
            tray?;
            #[cfg(target_os = "linux")]
            if let Err(error) = tray { window_trace(&handle, &format!("tray unavailable: {error}")); }

            #[cfg(windows)]
            system_tray::start(&handle);
            #[cfg(windows)]
            app_windows::watch_window_locations(handle.clone());
            // Do not block the Windows event loop while WebView2 starts.
            std::thread::spawn(move || {
                #[cfg(windows)]
                if let Err(error) = usage_integration::migrate_executable_references() {
                    window_trace(&handle, &format!("executable reference migration: {error}"));
                }
                for delay_seconds in [1, 2, 4, 8, 0] {
                    match spawn_docks(&handle) {
                        Ok(()) => break,
                        Err(error) => {
                            window_trace(&handle, &format!("dock startup failed: {error}"));
                            if delay_seconds == 0 {
                                #[cfg(windows)] {
                                    let _=taskbar::set_hidden(false);
                                    repair::notify("ドックを表示できませんでした。再起動または上書きインストールをお試しください。");
                                    handle.exit(1);
                                }
                                return;
                            }
                            std::thread::sleep(std::time::Duration::from_secs(delay_seconds));
                        }
                    }
                }

                #[cfg(target_os = "macos")]
                {
                    let settings = handle.state::<Mutex<Settings>>();
                    let settings = settings.lock().unwrap_or_else(|error| error.into_inner());
                    if let Err(error) = native_dock::set_hidden(&handle, settings.hide_macos_dock) {
                        window_trace(&handle, &format!("macOS Dock preference: {error}"));
                    }
                }
            });
            Ok(())
        });
    #[cfg(not(target_os = "macos"))]
    builder.run(tauri::generate_context!()).expect("error while running SpanDock");
    #[cfg(target_os = "macos")]
    builder.build(tauri::generate_context!()).expect("error while building SpanDock")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                let settings = app.state::<Mutex<Settings>>();
                let _settings = settings.lock().unwrap_or_else(|error| error.into_inner());
                if let Err(error) = native_dock::set_hidden(app, false) {
                    window_trace(app, &format!("restore macOS Dock preference: {error}"));
                }
            }
        });
    #[cfg(windows)]
    let _=taskbar::set_hidden(false);
    if let Some(child)=fixture.as_mut(){let _=child.kill();let _=child.wait();}
}
