use std::sync::{Mutex, OnceLock, atomic::{AtomicU64, Ordering}};
use serde::Serialize;
use tauri::{Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use crate::WidgetMenuEntry;
#[derive(Clone, Serialize, Default)]
pub struct Popup { owner: String, generation: u64, items: Vec<WidgetMenuEntry>, tray: bool, include_visible: bool, quick: bool, columns: usize }
static STATE: OnceLock<Mutex<Popup>> = OnceLock::new();
fn state() -> &'static Mutex<Popup> { STATE.get_or_init(|| Mutex::new(Popup::default())) }

struct PanelDisplay { event: Option<(String,serde_json::Value)>, focus: bool }
#[derive(Default)]
struct PanelLoad { ready: bool, pending: Option<PanelDisplay> }
fn panel_loads() -> &'static Mutex<std::collections::HashMap<String,PanelLoad>> {
    static LOADS: OnceLock<Mutex<std::collections::HashMap<String,PanelLoad>>> = OnceLock::new();
    LOADS.get_or_init(Mutex::default)
}

pub(crate) fn begin_panel_load(label: &str) -> Result<(),String> {
    let mut loads=panel_loads().lock().map_err(|error|error.to_string())?;
    loads.insert(label.into(),PanelLoad::default());
    Ok(())
}
pub(crate) fn forget_panel_load(label: &str) {
    if let Ok(mut loads)=panel_loads().lock(){loads.remove(label);}
    if let Ok(mut loads)=mini_loads().lock(){loads.remove(label);}
}

fn display_panel(panel: &WebviewWindow, display: PanelDisplay) -> Result<(),String> {
    if let Some((event,payload))=display.event{let _=panel.emit(&event,payload);}
    let label = panel.label();
    if matches!(label, "menu" | "widget-menu") {
        // The frame subclass is already installed before the menu is marked ready.
        // A hidden, prepared menu does not need a synchronous DWM flush on show.
        panel.show().map_err(|error| error.to_string())?;
        if display.focus { panel.set_focus().map_err(|error| error.to_string())?; }
        return Ok(());
    }
    let internal = !matches!(label, "x-mini" | "instagram-mini" | "youtube-mini" | "mini-browser" | "gemini-usage-web" | "claude-usage-web" | "muse-usage-web" | "nas-finder" | "nas-console")
        && !label.starts_with("music-mini-") && !label.starts_with("video-mini-");
    if internal {
        let window = panel.clone();
        return panel.run_on_main_thread(move || {
            if let Err(error) = crate::dock_region::show_borderless(&window, display.focus) {
                eprintln!("Failed to show {}: {error}", window.label());
            } else if window.label().starts_with("dock-") {
                #[cfg(target_os = "macos")]
                eprintln!("SpanDock macOS dock shown");
                if let Err(error)=crate::reserve_visible_dock(&window) {
                    crate::window_trace(window.app_handle(),&format!("failed to reserve work area: {error}"));
                }
            }
        }).map_err(|error| error.to_string());
    }
    panel.show().map_err(|error| error.to_string())?;
    if display.focus {
        panel.set_focus().map_err(|error| error.to_string())?;
    }
    Ok(())
}

pub(crate) fn reveal_local_panel(panel: &WebviewWindow,event: Option<(&str,serde_json::Value)>,focus: bool) -> Result<(),String> {
    let display=PanelDisplay {event:event.map(|(name,value)|(name.into(),value)),focus};
    {
        let mut loads=panel_loads().lock().map_err(|error|error.to_string())?;
        if let Some(load)=loads.get_mut(panel.label()) {
            if !load.ready {
                load.pending=Some(display);
                return Ok(());
            }
        }
    }
    display_panel(panel,display)
}

pub(crate) fn local_panel_loaded(panel: WebviewWindow,payload: tauri::webview::PageLoadPayload<'_>) {
    if !matches!(payload.event(),tauri::webview::PageLoadEvent::Finished)
        || !(payload.url().path().ends_with(".html")||panel.label().starts_with("dock-")&&payload.url().path()=="/"){return;}
    if panel.label().starts_with("dock-") {
        // Retain a fallback if startup JavaScript cannot signal completion.
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_secs(2)).await;
            finish_panel_load(&panel);
        });
    } else {
        #[cfg(windows)]
        crate::reduce_webview_memory(&panel);
        let _=crate::dock_region::remove_native_frame(&panel);
        if panel.label() == "menu" { finish_panel_load(&panel); }
        else { finish_after_layout(panel); }
    }
}

fn finish_after_layout(panel: WebviewWindow) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(35)).await;
        finish_panel_load(&panel);
    });
}

fn external_panel_loaded(panel: WebviewWindow,payload: tauri::webview::PageLoadPayload<'_>) {
    if matches!(payload.event(),tauri::webview::PageLoadEvent::Finished)&&is_web_address(payload.url()){
        finish_panel_load(&panel);
    }
}

const MINI_LOADING: &str = " · 読み込み中…";
const MINI_SLOW: &str = " · 読み込みに時間がかかっています";

fn mini_loads() -> &'static Mutex<std::collections::HashMap<String, std::time::Instant>> {
    static LOADS: OnceLock<Mutex<std::collections::HashMap<String, std::time::Instant>>> = OnceLock::new();
    LOADS.get_or_init(Mutex::default)
}

fn mini_browser_trace(panel: &WebviewWindow, metric: &str, elapsed: std::time::Duration) {
    if std::env::args().any(|arg| arg == "--mini-browser-diagnostics") {
        let message = format!("mini-browser {} {metric} {} ms", panel.label(), elapsed.as_millis());
        eprintln!("{message}");
        crate::window_trace(panel.app_handle(), &message);
    }
}

fn arm_mini_navigation(app: &tauri::AppHandle, label: &str, restart: bool) {
    let started = std::time::Instant::now();
    let Ok(mut loads) = mini_loads().lock() else { return; };
    if !restart && loads.contains_key(label) { return; }
    loads.insert(label.to_owned(), started);
    drop(loads);

    let label = label.to_owned();
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(8)).await;
        let Some(window) = app.get_webview_window(&label) else { return; };
        let update = window.clone();
        let _ = window.run_on_main_thread(move || {
            let pending = mini_loads().lock().is_ok_and(|loads| loads.get(&label) == Some(&started));
            if !pending { return; }
            if let Ok(title) = update.title() {
                if let Some(base) = title.strip_suffix(MINI_LOADING) {
                    let _ = update.set_title(&format!("{base}{MINI_SLOW}"));
                }
            }
        });
    });
}

fn mini_browser_page_loaded(panel: WebviewWindow, payload: tauri::webview::PageLoadPayload<'_>) {
    if !is_web_address(payload.url()) { return; }
    if matches!(payload.event(), tauri::webview::PageLoadEvent::Started) {
        arm_mini_navigation(panel.app_handle(), panel.label(), false);
        if let Ok(title) = panel.title() {
            if !title.ends_with(MINI_LOADING) && !title.ends_with(MINI_SLOW) {
                let _ = panel.set_title(&format!("{title}{MINI_LOADING}"));
            }
        }
    } else {
        let started = mini_loads().lock().ok().and_then(|mut loads| loads.remove(panel.label()));
        if let Some(started) = started { mini_browser_trace(&panel, "navigation", started.elapsed()); }
        if let Ok(title) = panel.title() {
            if let Some(base) = title.strip_suffix(MINI_LOADING).or_else(|| title.strip_suffix(MINI_SLOW)) {
                let _ = panel.set_title(base);
            }
        }
    }
}

fn finish_panel_load(panel: &WebviewWindow) {
    let pending=panel_loads().lock().ok().and_then(|mut loads|{
        let load=loads.get_mut(panel.label())?;
        load.ready=true;
        load.pending.take()
    });
    if let Some(display)=pending{let _=display_panel(panel,display);}
}

pub(crate) const CONTENT_READY_SCRIPT: &str = r#"
    window.dualdockContentReady = (...tasks) => {
        Promise.race([Promise.allSettled(tasks), new Promise(resolve => setTimeout(resolve, 500))])
            .then(() => window.__TAURI__.core.invoke("content_panel_ready"))
            .catch(() => {});
    };
"#;

#[tauri::command]
pub fn content_panel_ready(window:WebviewWindow)->Result<(),String>{
    let label = window.label();
    if !matches!(label,"weather"|"calendar"|"clock-popup"|"volume-popup"|"calculator"|"github-panel"|"system"|"ai-usage"|"notifications"|"notifications-toast"|"widget-menu"|"launcher-search"|"start-menu"|"cloud-drive")
        && !label.starts_with("sns-") && !label.starts_with("music-player-") && !label.starts_with("dock-") {
        return Err("対応するパネルから実行してください".into());
    }
    if !label.starts_with("dock-") {
        let _=crate::dock_region::remove_native_frame(&window);
    }
    if label == "widget-menu" { finish_panel_load(&window); }
    else { finish_after_layout(window); }
    Ok(())
}

#[tauri::command]
pub async fn open_gemini_usage(window: WebviewWindow) -> Result<(),String> {
    if !(window.label().starts_with("dock-")||window.label()=="ai-usage") {return Err("使用量画面から開いてください".into());}
    let app=window.app_handle();
    let panel=if let Some(panel)=app.get_webview_window("gemini-usage-web"){panel}else{
        begin_panel_load("gemini-usage-web")?;
        WebviewWindowBuilder::new(app,"gemini-usage-web",WebviewUrl::External("https://gemini.google.com/usage".parse().unwrap()))
            .title("Gemini Web · 設定 → 使用量の上限を開いてください")
            .background_color(tauri::window::Color(24,24,29,255))
            .inner_size(840.0,800.0).min_inner_size(260.0,220.0).resizable(true).always_on_top(true).visible(false).zoom_hotkeys_enabled(true)
            .on_page_load(external_panel_loaded)
            .initialization_script(include_str!("../../src/gemini-usage-reader.js"))
            .on_navigation(|url|url.scheme()=="https"&&matches!(url.host_str(),Some("gemini.google.com"|"accounts.google.com"|"myaccount.google.com")))
            .on_document_title_changed(|window,title|{
                if window.url().ok().and_then(|url|url.host_str().map(str::to_owned)).as_deref()!=Some("gemini.google.com"){return;}
                let Some(payload)=title.strip_prefix("DualDockUsage:") else{return};
                if payload.len()>4096{return;}
                let Ok(value)=serde_json::from_str::<serde_json::Value>(payload) else{return};
                let Some(rows)=value["rows"].as_array() else{return};
                if rows.is_empty()||rows.len()>2||rows.iter().any(|row|!matches!(row["scope"].as_str(),Some("plan"|"weekly"))||!row["used_percent"].as_f64().is_some_and(|n|n.is_finite()&&(0.0..=100.0).contains(&n))){return;}
                let Some(home)=std::env::var_os("USERPROFILE") else{return};
                let directory=std::path::PathBuf::from(home).join(".dualdock");
                if std::fs::create_dir_all(&directory).is_ok(){let _=std::fs::write(directory.join("gemini-web-usage.json"),payload);}
                let _=window.set_title("Gemini Web · 使用量を取得しました");
            }).build().map_err(|e|e.to_string())?
    };
    let owner=window.inner_size().map_err(|e|e.to_string())?;
    let scale=window.scale_factor().map_err(|e|e.to_string())?;
    show_mini_browser(&window,&panel,owner.width as f64/scale/2.0,owner.height as f64/scale/2.0,840.0,800.0)
}

#[tauri::command]
pub async fn open_provider_usage(window: WebviewWindow, provider: String) -> Result<(), String> {
    if window.label() != "ai-usage" && !window.label().starts_with("dock-") {
        return Err("AI使用量画面から開いてください。".into());
    }
    let (source, label, address, site, title, reader, login_hosts): (_, _, _, _, _, _, &[_]) = match provider.as_str() {
        "claude" => ("claude-web", "claude-usage-web", "https://claude.ai/settings/usage", "claude.ai",
            "Claude · 設定 → 使用量", include_str!("../../bridge/browser-usage/claude-reader.js"),
            &["accounts.google.com"]),
        "muse" => ("muse", "muse-usage-web", "https://muse.ai/", "muse.ai",
            "Muse · 設定 → 一般 → 使用量", include_str!("../../bridge/browser-usage/muse-reader.js"),
            &["auth.meta.com", "www.meta.com", "meta.com", "www.facebook.com", "accountscenter.meta.com", "accountscenter.facebook.com", "www.instagram.com", "accounts.google.com"]),
        _ => return Err("対応していないサービスです。".into()),
    };
    let app = window.app_handle();
    let hosts = move |url: &reqwest::Url| url.scheme() == "https"
        && url.host_str().is_some_and(|host| host == site || provider_host_alias(site, host) || login_hosts.contains(&host));
    let url = reqwest::Url::parse(address).map_err(|error| error.to_string())?;
    let existing = app.get_webview_window(label);
    let start_navigation = existing.as_ref().is_none_or(|panel| {
        panel.url().map_or(true, |current| current.as_str() == "about:blank")
    });
    let panel = if let Some(panel) = existing { panel } else {
        use tauri::menu::{Menu, MenuItem};
        let reload_id = format!("{label}-reload");
        let external_id = format!("{label}-external");
        let reload = MenuItem::with_id(app, reload_id.as_str(), "再読み込み", true, None::<&str>).map_err(|e| e.to_string())?;
        let external = MenuItem::with_id(app, external_id.as_str(), "通常のブラウザーで開く", true, None::<&str>).map_err(|e| e.to_string())?;
        let menu = Menu::with_items(app, &[&reload, &external]).map_err(|e| e.to_string())?;
        let start_url = url.clone();
        WebviewWindowBuilder::new(app, label, WebviewUrl::External("about:blank".parse().unwrap()))
            .title(format!("{title} · 読み込み中")).inner_size(820.0, 760.0).min_inner_size(360.0, 280.0)
            .background_color(tauri::window::Color(24,24,29,255))
            .visible(false).always_on_top(true).zoom_hotkeys_enabled(true)
            .menu(menu)
            .on_menu_event(move |owner, event| {
                let id: &str = event.id().as_ref();
                if id != reload_id && id != external_id { return; }
                let Some(panel) = owner.app_handle().get_webview_window(label) else { return };
                let from_start = start_url.clone();
                let use_browser = id == external_id;
                tauri::async_runtime::spawn(async move {
                    if use_browser {
                        let _ = tauri::async_runtime::spawn_blocking(move || crate::launch_target(address.into())).await;
                    } else if panel.url().is_ok_and(|current| current.as_str() != "about:blank") {
                        let _ = panel.reload();
                    } else {
                        let _ = panel.navigate(from_start);
                    }
                });
            })
            .disable_drag_drop_handler().on_navigation(move |destination| destination.as_str() == "about:blank" || hosts(destination))
            .on_page_load(move |panel, payload| {
                if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished) && is_web_address(payload.url()) {
                    let _ = panel.set_title(title);
                }
            })
            .initialization_script(format!("window.__DD_USAGE_EMBEDDED = true;\n{reader}"))
            .on_document_title_changed(move |panel, text| {
                let Some(rows) = text.strip_prefix("DualDockProviderUsage:") else { return };
                let Ok(url) = panel.url() else { return };
                let Some(host) = url.host_str() else { return };
                if url.scheme() != "https" || (host != site && !provider_host_alias(site, host)) { return; }
                if site == "claude.ai" && !url.path().starts_with("/settings/usage")
                    && !url.fragment().is_some_and(|hash| hash.starts_with("settings/usage")) { return; }
                if crate::usage_integration::record_browser_snapshot(source, rows) {
                    let _ = panel.set_title(&format!("{title} · 取得済み"));
                    let _ = panel.emit("ai-usage-snapshot", source);
                }
            }).build().map_err(|error| error.to_string())?
    };
    let owner = window.inner_size().map_err(|error| error.to_string())?;
    let scale = window.scale_factor().map_err(|error| error.to_string())?;
    show_mini_browser(&window, &panel, owner.width as f64 / scale / 2.0, owner.height as f64 / scale / 2.0, 820.0, 760.0)?;
    if start_navigation {
        panel.navigate(url).map_err(|error| format!("使用量ページを開けませんでした。{error}"))?;
    }
    Ok(())
}

fn provider_host_alias(site: &str, host: &str) -> bool {
    site == "muse.ai" && host == "www.muse.ai"
}

const X_MINI_TABS: [(&str, &str, &str); 5] = [
    ("home", "ホーム", "/home"),
    ("post", "＋ 投稿する", "/compose/post"),
    ("messages", "DM", "/messages"),
    ("mentions", "メンション", "/notifications/mentions"),
    ("notifications", "通知", "/notifications"),
];

fn x_mini_route(view: &str) -> Option<(reqwest::Url, String)> {
    let (_, label, path) = X_MINI_TABS.iter().find(|(tab, _, _)| *tab == view)?;
    Some((reqwest::Url::parse(&format!("https://x.com{path}")).ok()?, format!("X · {label}")))
}

/// X is an external top-level webview with a window-owned navigation menu.
/// Its web login session is separate from the browser and the API token.
#[tauri::command]
pub async fn open_x_mini(window: WebviewWindow, view: String, x: f64, y: f64) -> Result<(), String> {
    let opened = std::time::Instant::now();
    if !window.label().starts_with("dock-") { return Err("ドックから開いてください".into()); }
    let (url, title) = x_mini_route(&view).ok_or("未対応のX画面です")?;
    let app=window.app_handle();
    let panel=if let Some(panel)=app.get_webview_window("x-mini") {
        if panel.url().ok().as_ref() != Some(&url) {
            panel.set_title(&format!("{title}{MINI_LOADING}")).map_err(|error| error.to_string())?;
            arm_mini_navigation(panel.app_handle(), panel.label(), true);
            panel.navigate(url).map_err(|error| error.to_string())?;
        }
        panel
    }else{
        use tauri::menu::{Menu, MenuItem};
        let menu = Menu::new(app).map_err(|error| error.to_string())?;
        for (id, label, _) in X_MINI_TABS {
            let item = MenuItem::with_id(app, format!("x-mini-{id}"), label, true, None::<&str>)
                .map_err(|error| error.to_string())?;
            menu.append(&item).map_err(|error| error.to_string())?;
        }
        arm_mini_navigation(app, "x-mini", true);
        WebviewWindowBuilder::new(app,"x-mini",WebviewUrl::External(url))
            .title(format!("{title}{MINI_LOADING}")).inner_size(620.0,780.0).min_inner_size(260.0,220.0)
            .background_color(tauri::window::Color(24,24,29,255))
            .decorations(true).resizable(true).always_on_top(true).skip_taskbar(true).visible(false).zoom_hotkeys_enabled(true)
            .menu(menu)
            .on_menu_event(|owner, event| {
                let Some(view) = event.id().as_ref().strip_prefix("x-mini-") else { return };
                let Some((url, title)) = x_mini_route(view) else { return };
                let Some(panel) = owner.app_handle().get_webview_window("x-mini") else { return };
                tauri::async_runtime::spawn(async move {
                    if panel.url().ok().as_ref() != Some(&url) {
                        let _ = panel.set_title(&format!("{title}{MINI_LOADING}"));
                        arm_mini_navigation(panel.app_handle(), panel.label(), true);
                        let _ = panel.navigate(url);
                    }
                });
            })
            .on_navigation(|url| url.scheme()=="https" && url.host_str().is_some_and(|host|
                host=="x.com"||host.ends_with(".x.com")||host=="twitter.com"||host.ends_with(".twitter.com")))
            .on_page_load(mini_browser_page_loaded)
            .disable_drag_drop_handler().build().map_err(|e|e.to_string())?
    };
    show_mini_browser(&window,&panel,x,y,620.0,780.0)?;
    mini_browser_trace(&panel, "first-visible", opened.elapsed());
    Ok(())
}

fn is_web_address(url: &reqwest::Url) -> bool {
    matches!(url.scheme(),"https"|"http") && url.host_str().is_some()
        && url.username().is_empty() && url.password().is_none()
}

pub(crate) fn web_music_provider(url: &reqwest::Url) -> Option<&'static str> {
    if url.scheme()!="https" {return None;}
    match url.host_str()? {
        "music.youtube.com"=>Some("youtube-music"),
        "open.spotify.com"=>Some("spotify"),
        "music.apple.com"=>Some("apple-music"),
        "music.amazon.co.jp"|"music.amazon.com"=>Some("amazon-music"),
        _=>None,
    }
}

#[cfg(target_os = "macos")]
fn spotify_desktop_user_agent() -> Option<&'static str> {
    static USER_AGENT: OnceLock<Option<String>> = OnceLock::new();
    USER_AGENT.get_or_init(|| {
        let output = std::process::Command::new("/usr/bin/plutil")
            .args(["-extract", "CFBundleShortVersionString", "raw",
                "/Applications/Safari.app/Contents/Info.plist"])
            .output().ok()?;
        if !output.status.success() { return None; }
        let version = std::str::from_utf8(&output.stdout).ok()?.trim();
        if version.is_empty() || !version.split('.').all(|part|
            !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit())) {
            return None;
        }
        Some(format!("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/{version} Safari/605.1.15"))
    }).as_deref()
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
fn open_chromium_media(
    app: &tauri::AppHandle,
    service: &str,
    url: &reqwest::Url,
    preload: bool,
) -> Result<bool, String> {
    let resources = app.path().resource_dir().map_err(|error| error.to_string())?;
    #[cfg(target_os = "macos")]
    let (bundle, executable) = (
        resources.join("../Helpers/SpanDock-Widevine"),
        format!("{}/Electron.app/Contents/MacOS/Electron", std::env::consts::ARCH),
    );
    #[cfg(target_os = "windows")]
    let (bundle, executable) = (resources.join("SpanDock-Widevine"), "x86_64/electron.exe");
    let runtime = bundle.join(executable);
    let entry = bundle.join("player");
    if !runtime.is_file() || !entry.join("main.cjs").is_file() {
        return Ok(false);
    }
    if preload {
        return Ok(true);
    }
    let config = app.path().app_data_dir().map_err(|error| error.to_string())?;
    let gpu = app.state::<Mutex<crate::Settings>>().lock().map(|s|s.video_gpu.clone()).unwrap_or_default();
    let mut child = std::process::Command::new(runtime)
        .env("SPANDOCK_VIDEO_GPU", gpu)
        .arg(entry)
        .arg(service)
        .arg(config.join("Chromium"))
        .arg(config.join("video-window-sizes.json"))
        // Chromium's Windows launch check requires the URL to be the final argument.
        .arg(url.as_str())
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map_err(|error| format!("Chromium ミニブラウザーを起動できませんでした。{error}"))?;
    std::thread::spawn(move || { let _ = child.wait(); });
    Ok(true)
}

#[tauri::command]
pub async fn open_mini_browser(window: WebviewWindow, address: String, x: f64, y: f64, nas: Option<bool>, preload: Option<bool>, compact_video: Option<bool>) -> Result<(),String> {
    let opened = std::time::Instant::now();
    let url=reqwest::Url::parse(address.trim()).map_err(|_|"有効なURLを入力してください")?;
    if !is_web_address(&url) {return Err("HTTPまたはHTTPSのURLを入力してください".into());}
    let app=window.app_handle();
    let nas = nas.unwrap_or(false);
    let video = (!nas).then(|| crate::video_titles::provider(&url)).flatten();
    let provider = if nas { None } else { web_music_provider(&url) };
    let preload = preload.unwrap_or(false);
    let video_home = matches!(url.as_str(), "https://www.netflix.com/jp/" | "https://www.primevideo.com/" |
        "https://www.disneyplus.com/ja-jp" | "https://www.hulu.jp/" | "https://www.unext.jp/" | "https://www.youtube.com/");
    if preload && (nas || !video_home && (provider.is_none() || url.path() != "/" || url.query().is_some() || url.fragment().is_some() || url.port().is_some() || !url.username().is_empty() || url.password().is_some())) {
        return Err("Unsupported preload address".into());
    }
    if !window.label().starts_with("dock-")
        &&!(provider.is_some() && window.label()=="music-player-all")
        &&!provider.is_some_and(|name|window.label()==format!("music-player-{name}")){
        return Err("ドックまたは対応するミニプレーヤーから開いてください".into());
    }
    let netflix_on_macos = cfg!(target_os = "macos") && video == Some("netflix");
    let spotify_on_macos = cfg!(target_os = "macos") && provider == Some("spotify");
    let site_managed_media = netflix_on_macos || spotify_on_macos;
    if site_managed_media && preload {
        return Ok(());
    }
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    if let Some(service) = video.or_else(|| provider.filter(|name| cfg!(target_os="macos") || *name == "spotify"))
    {
        if !compact_video.unwrap_or(false) && open_chromium_media(app, service, &url, preload)? {
            return Ok(());
        }
    }
    let compact_video = compact_video.unwrap_or(false) && provider.is_some();
    let finder = nas && url.scheme() == "https" && url.host_str() == Some("find.ugnas.com");
    let host = url.host_str().unwrap_or_default();
    let social = match (url.scheme(), host) {
        ("https", "instagram.com" | "www.instagram.com") => Some(("instagram-mini", 620.0, 670.0)),
        ("https", "youtube.com" | "www.youtube.com" | "m.youtube.com") => Some(("youtube-mini", 775.0, 680.0)),
        _ => None,
    };
    let label = match (nas, finder, provider, video, social) {
        (true, true, _, _, _) => "nas-finder".into(),
        (true, false, _, _, _) => "nas-console".into(),
        (_, _, Some(name), _, _) => format!("music-mini-{name}"),
        (_, _, _, Some(name), _) => format!("video-mini-{name}"),
        (_, _, _, _, Some((name, _, _))) => name.into(),
        _ => "mini-browser".into(),
    };
    let (width,height)=if nas {(1040.0,840.0)}else if provider.is_some(){(780.0,800.0)}
        else {social.map(|(_,width,height)|(width,height)).unwrap_or((940.0,800.0))};
    let (width,height) = video
        .map(|service| crate::video_sizes::preferred(app,service,(width,height)))
        .unwrap_or((width,height));
    let title = if finder { "UGREEN NAS · LAN検索".into() }
        else if nas { format!("UGOS 管理画面 · {host}") }
        else { format!("SpanDock · {host}") };
    // A click can arrive while the hidden music webview is being created.
    type ServiceLocks = std::collections::HashMap<&'static str, std::sync::Arc<tokio::sync::Mutex<()>>>;
    static MEDIA_OPEN: std::sync::OnceLock<std::sync::Mutex<ServiceLocks>> = std::sync::OnceLock::new();
    if preload && app.get_webview_window(&label).is_some() { return Ok(()); }
    let service = provider.or(video).or_else(|| (label == "youtube-mini").then_some("youtube"));
    let _opening = if let Some(service) = service {
        let lock = MEDIA_OPEN.get_or_init(Default::default).lock().map_err(|e|e.to_string())?
            .entry(service).or_default().clone();
        Some(lock.lock_owned().await)
    } else { None };
    let panel=if let Some(panel)=app.get_webview_window(&label) {
        if preload { return Ok(()); }
        if compact_video {
            if panel.url().ok().as_ref().and_then(web_music_provider)!=provider {return Err("動画の再生元が変わりました".into());}
            #[cfg(windows)]
            panel.eval("window.dispatchEvent(new Event('spandock-video-compact'))").map_err(|e|e.to_string())?;
            // On WebKitGTK, keep the site's original video surface and controls during a native resize.
            #[cfg(target_os="linux")]
            panel.eval("window.dispatchEvent(new Event('spandock-video-in-view'))").map_err(|e|e.to_string())?;
            return show_mini_browser(&window,&panel,x,y,480.0,310.0);
        }
        if provider.is_some(){
            panel.eval("window.dispatchEvent(new Event('spandock-video-restore'))").map_err(|e|e.to_string())?;
        }
        let current = panel.url().ok();
        let same_page = current.as_ref() == Some(&url);
        let reuse_nas = nas && !finder && current.as_ref().is_some_and(|current|
            current.origin() == url.origin() && url.path() == "/" && url.query().is_none() && url.fragment().is_none());
        let request_lyrics = provider == Some("spotify") && url.path() == "/lyrics";
        let spotify_home = url.path() == "/" && url.query().is_none() && url.fragment().is_none();
        let retain_music = (!spotify_on_macos || spotify_home || request_lyrics)
            && (!request_lyrics || current.as_ref().is_some_and(|page| page.path()=="/lyrics"))
            && provider.is_some() && current.as_ref().is_some_and(|current|
            web_music_provider(current)==provider || current.as_str()=="about:blank");
        let retain_video = video.is_some() && (!netflix_on_macos || video_home)
            && current.as_ref().and_then(crate::video_titles::provider)==video;
        if request_lyrics && current.as_ref().and_then(web_music_provider)==Some("spotify") {
            panel.eval(r#"if (location.pathname !== '/lyrics') {
                const button = document.querySelector('button[data-testid="lyrics-button"],button[aria-label="Lyrics"],button[aria-label="歌詞"]');
                if (button && !button.disabled) {
                    if (button.getAttribute('aria-pressed') !== 'true') button.click();
                } else { location.assign('/lyrics'); }
            }"#).map_err(|e|e.to_string())?;
        } else if !same_page && !reuse_nas && !retain_music && !retain_video {
            panel.set_title(&format!("{title}{MINI_LOADING}")).map_err(|error| error.to_string())?;
            arm_mini_navigation(panel.app_handle(), panel.label(), true);
            panel.navigate(url).map_err(|error| error.to_string())?;
        }
        panel
    } else {
        if compact_video{return Err("動画の再生画面が閉じられました".into());}
        arm_mini_navigation(app, &label, true);
        let builder=WebviewWindowBuilder::new(app,&label,WebviewUrl::External(url))
            .title(format!("{title}{MINI_LOADING}")).inner_size(width,height).min_inner_size(260.0,220.0)
            .background_color(tauri::window::Color(24,24,29,255))
            .decorations(true).resizable(true).always_on_top(true).skip_taskbar(true).visible(false).zoom_hotkeys_enabled(true)
            .on_navigation(is_web_address).disable_drag_drop_handler();
        #[cfg(target_os = "macos")]
        let builder = if spotify_on_macos {
            // Spotify serves its app promotion to the generic WKWebView user agent.
            match spotify_desktop_user_agent() {
                Some(user_agent) => builder.user_agent(user_agent),
                None => builder,
            }
        } else { builder };
        #[cfg(target_os = "macos")]
        let builder = if netflix_on_macos {
            // S7706 calls for a fresh site state. A dedicated persistent store
            // gives Netflix one without deleting cookies or other sites' data.
            builder.data_store_identifier([
                0x4c, 0x38, 0x76, 0xe1, 0xd0, 0x98, 0x4a, 0x83,
                0xb3, 0xb8, 0xb6, 0x33, 0xf0, 0x2a, 0xc8, 0x18,
            ])
        } else { builder };
        let builder=builder.on_page_load(mini_browser_page_loaded);
        // Let sites manage protected media buffering inside WKWebView on macOS.
        let builder = if !site_managed_media && (provider.is_some() || video.is_some() || label == "youtube-mini") {
            builder.initialization_script(include_str!("../../src/media-buffer.js"))
        } else { builder };
        let builder=if video.is_some() {
            builder.initialization_script(include_str!("../../src/video-web-reader.js"))
                .on_document_title_changed(|window,title|crate::video_titles::record(&window,&title))
        }else{builder};
        let builder=if provider.is_some() {
            builder.initialization_script(include_str!("../../src/music-web-reader.js"))
                .on_document_title_changed(|window,title|crate::system_media::record_web_music(&window,&title))
        }else{builder};
        builder.build().map_err(|e|e.to_string())?
    };
    if preload { return Ok(()); }
    show_mini_browser(&window,&panel,x,y,width,height)?;
    mini_browser_trace(&panel, "first-visible", opened.elapsed());
    Ok(())
}

fn show_mini_browser(window: &WebviewWindow, panel: &WebviewWindow, x: f64, y: f64, width: f64, height: f64) -> Result<(),String> {
    if panel.is_minimized().map_err(|e|e.to_string())? {
        panel.unminimize().map_err(|e|e.to_string())?;
    }
    let dock=window.outer_position().map_err(|e|e.to_string())?;
    let dock_size=window.outer_size().map_err(|e|e.to_string())?;
    let scale=window.scale_factor().map_err(|e|e.to_string())?;
    if let Some(monitor)=window.current_monitor().map_err(|e|e.to_string())? {
        let (at_top, idle_height) = {
            let settings = window.app_handle().state::<std::sync::Mutex<crate::Settings>>();
            let cfg = settings.lock().map_err(|e|e.to_string())?;
            (cfg.edge == "top", crate::dock_region::idle_height(&cfg))
        };
        let area=monitor.work_area();
        let gap=(8.0*scale).round() as i32;
        let strip=(f64::from(idle_height)*scale).round() as i32;
        let left=area.position.x+gap;
        let right=(area.position.x+area.size.width as i32-gap).max(left+1);
        let area_top=area.position.y+gap;
        let area_bottom=(area.position.y+area.size.height as i32-gap).max(area_top+1);
        let (mut top,mut bottom)=if !window.label().starts_with("dock-"){
            (area_top,area_bottom)
        }else if at_top{
            (area_top.max(dock.y+strip+gap),area_bottom)
        }else{
            (area_top,area_bottom.min(dock.y+dock_size.height as i32-strip-gap))
        };
        if bottom-top<(360.0*scale) as i32{top=area_top;bottom=area_bottom;}
        let inner=panel.inner_size().map_err(|e|e.to_string())?;
        let outer=panel.outer_size().map_err(|e|e.to_string())?;
        let frame_x=outer.width.saturating_sub(inner.width) as i32;
        let frame_y=outer.height.saturating_sub(inner.height) as i32;
        let w=((width*scale).round() as i32).clamp(1,right-left);
        let h=((height*scale).round() as i32).clamp(1,bottom-top);
        let center=dock.x+(x*scale).round() as i32;
        let panel_y=if at_top{top}else{bottom-h};
        let target_size = PhysicalSize::new((w-frame_x).max(1) as u32,(h-frame_y).max(1) as u32);
        if inner != target_size {
            panel.set_size(target_size).map_err(|e|e.to_string())?;
        }
        panel.set_position(PhysicalPosition::new((center-w/2).clamp(left,right-w),panel_y)).map_err(|e|e.to_string())?;
        let zoom=(f64::from(w-frame_x)/(scale*width)).min(f64::from(h-frame_y)/(scale*height)).clamp(0.7,1.0);
        let _=panel.set_zoom(zoom);
    }else{
        place(window,panel,Some((x,y)),width,height)?;
    }
    panel.show().map_err(|error| error.to_string())?;
    panel.set_focus().map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn open_music_player(window:WebviewWindow,provider:Option<String>,x:f64,y:f64)->Result<(),String>{
    if !window.label().starts_with("dock-"){return Err("ドックから開いてください".into());}
    let provider=provider.as_deref().unwrap_or("all");
    if !matches!(provider,"all"|"spotify"|"youtube-music"|"apple-music"|"amazon-music"){
        return Err("無効な音楽サービスです".into());
    }
    #[cfg(target_os="macos")]
    {
        let url=reqwest::Url::parse(&format!("https://open.spotify.com/#sd-player-{provider}")).map_err(|e|e.to_string())?;
        if open_chromium_media(window.app_handle(),"spotify",&url,false)? {return Ok(())}
    }
    let label=format!("music-player-{provider}");
    let app=window.app_handle();
    let (width,height)=(430.0,if provider=="spotify" {225.0} else {205.0});
    let panel=if let Some(panel)=app.get_webview_window(&label){panel}else{
        begin_panel_load(&label)?;
        WebviewWindowBuilder::new(app,&label,WebviewUrl::App("music-player.html".into()))
            .title("SpanDock ミニプレーヤー").inner_size(width,height).decorations(false).transparent(true)
            .background_color(tauri::window::Color(0,0,0,0))
            .always_on_top(true).skip_taskbar(true).resizable(false).shadow(false).visible(false).focused(false)
            .initialization_script(CONTENT_READY_SCRIPT)
            .initialization_script(format!("window.__DD_MUSIC_PROVIDER={provider:?};"))
            .disable_drag_drop_handler().build().map_err(|error|error.to_string())?
    };
    place(&window,&panel,Some((x,y)),width,height)?;
    reveal_local_panel(&panel,Some(("music-player-opened",serde_json::Value::Null)),true)
}

pub fn show(owner: WebviewWindow, items: Vec<WidgetMenuEntry>) -> Result<(), String> {
    show_anchored(owner, items, None)
}

pub fn show_anchored(owner: WebviewWindow, items: Vec<WidgetMenuEntry>, anchor: Option<(f64, f64)>) -> Result<(), String> {
    if items.is_empty() || items.len() > 40 { return Err("無効なメニュー項目数です".into()); }
    if items.iter().any(|i| i.id.len()>80 || i.label.len()>240) { return Err("メニュー項目が長すぎます".into()); }
    show_popup(owner, items, anchor, false, false)
}

#[tauri::command]
pub async fn toggle_tray_popup(window: WebviewWindow, x: f64, y: f64, include_visible: Option<bool>) -> Result<(), String> {
    let app = window.app_handle();
    let same_owner = {
        let current = state().lock().map_err(|error| error.to_string())?;
        current.tray && current.owner == window.label()
    };
    if same_owner {
        if let Some(popup) = app.get_webview_window("widget-menu") {
            if popup.is_visible().map_err(|error| error.to_string())? {
                return popup.hide().map_err(|error| error.to_string());
            }
        }
    }
    show_popup(window, Vec::new(), Some((x, y)), true, include_visible.unwrap_or(false))
}

fn widget_menu_window(app: &tauri::AppHandle) -> Result<WebviewWindow, String> {
    static CREATION: Mutex<()> = Mutex::new(());
    let _guard = CREATION.lock().map_err(|error| error.to_string())?;
    if let Some(window) = app.get_webview_window("widget-menu") { return Ok(window); }
    begin_panel_load("widget-menu")?;
    WebviewWindowBuilder::new(app,"widget-menu",WebviewUrl::App("widget-menu.html".into()))
        .title("SpanDock 操作メニュー").inner_size(356.0, 224.0).decorations(false).transparent(true)
        .background_color(tauri::window::Color(0,0,0,0))
        .always_on_top(true).skip_taskbar(true).resizable(false).shadow(false).visible(false).focused(false)
        .initialization_script(CONTENT_READY_SCRIPT)
        .disable_drag_drop_handler().build().map_err(|error| error.to_string())
}

fn show_popup(owner: WebviewWindow, items: Vec<WidgetMenuEntry>, anchor: Option<(f64, f64)>, tray: bool, include_visible: bool) -> Result<(), String> {
    static GENERATION: AtomicU64 = AtomicU64::new(0);
    let generation = GENERATION.fetch_add(1, Ordering::Relaxed)+1;
    let quick=anchor.is_some()&&!tray;
    let columns=if quick {items.len().div_ceil(5).clamp(1,3)}else{1};
    let (width,height)=if tray {
        (294.0,224.0)
    }else if quick {
        let available=owner.current_monitor().ok().flatten().map(|m|m.work_area().size.width as f64/m.scale_factor()-16.0).unwrap_or(1024.0);
        let width=(334.0*columns as f64).min(available);
        let label_width=(width/columns as f64-48.0).max(1.0);
        let height=items.chunks(columns).map(|row|row.iter().map(|item|{
            let text_width=item.label.chars().map(|c|if c.is_ascii(){8.0}else{14.0}).sum::<f64>();
            ((text_width/label_width).ceil()*19.0+17.0).max(36.0)
        }).fold(0.0,f64::max)+3.0).sum::<f64>();
        (width, height+76.0)
    }else{
        let label_widths:Vec<f64>=items.iter().map(|item|item.label.chars()
            .map(|character|if character.is_ascii(){7.0}else{13.0}).sum()).collect();
        let width=(label_widths.iter().copied().fold(0.0,f64::max)+60.0).clamp(356.0,560.0);
        let height=label_widths.iter().map(|length|((length/(width-60.0)).ceil()*19.0+18.0).max(39.0)).sum::<f64>();
        (width,(height+78.0).min(680.0))
    };
    let model = Popup { owner: owner.label().into(), generation, items, tray, include_visible, quick, columns };
    let payload = serde_json::to_value(&model).map_err(|error| error.to_string())?;
    *state().lock().map_err(|e|e.to_string())? = model;
    let popup=widget_menu_window(owner.app_handle())?;
    place(&owner,&popup,anchor,width,height)?;
    reveal_local_panel(&popup,Some(("widget-menu-updated",payload)),true)
}

#[tauri::command]
pub async fn open_calendar(window: WebviewWindow, x: f64, y: f64, edit: Option<bool>) -> Result<(), String> {
    show_data_panel_with_payload(&window,(x,y),"calendar","SpanDock カレンダー",(468.0,540.0),("calendar-opened",serde_json::json!({"edit":edit.unwrap_or(false)})),true)
}

#[tauri::command]
pub async fn open_weather_panel(window: WebviewWindow, x: f64, y: f64) -> Result<(), String> {
    show_data_panel(&window,(x,y),"weather","SpanDock 天気",(640.0,640.0),"weather-panel-opened")
}

#[tauri::command]
pub async fn open_system_panel(window: WebviewWindow, x: f64, y: f64) -> Result<(), String> {
    show_data_panel(&window,(x,y),"system","SpanDock システムモニター",(720.0,660.0),"system-panel-opened")
}

pub(crate) fn show_data_panel(window:&WebviewWindow, anchor:(f64,f64), label:&str, title:&str, size:(f64,f64), event:&str) -> Result<(),String> {
    show_data_panel_with_payload(window, anchor, label, title, size, (event, serde_json::Value::Null),true)
}

#[tauri::command]
pub async fn open_clock_popup(window: WebviewWindow, x: f64, y: f64, style: String) -> Result<(), String> {
    if !matches!(style.as_str(), "digital" | "flip" | "segment" | "analog") {
        return Err("未対応の時計です".into());
    }
    show_data_panel_with_payload(&window,(x,y),"clock-popup","SpanDock 時計",(620.0,340.0),
        ("clock-popup-opened",style.into()),true)
}

#[tauri::command]
pub async fn open_volume_popup(window: WebviewWindow, x: f64, y: f64) -> Result<(), String> {
    show_data_panel(&window,(x,y),"volume-popup","SpanDock 音量ミキサー",(460.0,460.0),"volume-popup-opened")
}

#[tauri::command]
pub async fn open_tool_widget(window: WebviewWindow, x: f64, y: f64, tool: String) -> Result<(), String> {
    if !window.label().starts_with("dock-") {
        return Err("ドックから開いてください".into());
    }
    let (title, size) = match tool.as_str() {
        "calculator" => ("SpanDock 電卓・単位換算", (390.0, 384.0)),
        "github-panel" => ("SpanDock GitHub", (600.0, 590.0)),
        _ => return Err("未対応のウィジェットです".into()),
    };
    show_data_panel(&window, (x, y), &tool, title, size, "tool-widget-opened")
}

#[derive(serde::Deserialize, serde::Serialize)]
pub struct LauncherSearchApp {
    name: String,
    path: String,
}

#[tauri::command]
#[cfg(windows)]
pub async fn open_secondary_start(window: WebviewWindow, x: f64, y: f64, apps: Vec<LauncherSearchApp>) -> Result<(), String> {
    if !window.label().starts_with("dock-") {
        return Err("ドックからスタートを開いてください".into());
    }
    show_data_panel_with_payload(&window, (x, y), "start-menu", "SpanDock スタート",
        (440.0, 460.0), ("start-menu-opened", serde_json::json!(apps)), true)
}

#[tauri::command]
pub async fn open_launcher_search(window: WebviewWindow, x: f64, y: f64, apps: Vec<LauncherSearchApp>, query: Option<String>, preview: Option<bool>) -> Result<(), String> {
    if !window.label().starts_with("dock-") {
        return Err("ドックから検索を開いてください".into());
    }
    let query: String = query.as_deref().unwrap_or("").trim().chars().take(512).collect();
    let preview = preview.unwrap_or(false);
    if preview && query.is_empty() {
        if let Some(panel) = window.app_handle().get_webview_window("launcher-search") {
            if let Ok(mut loads) = panel_loads().lock() {
                if let Some(load) = loads.get_mut("launcher-search") { load.pending = None; }
            }
            panel.hide().map_err(|error|error.to_string())?;
        }
        return Ok(());
    }
    let payload = serde_json::json!({"apps":apps,"query":query,"preview":preview,"file_search":cfg!(any(windows,target_os="macos"))});
    show_data_panel_with_payload(&window, (x, y), "launcher-search", "SpanDock 検索",
        (460.0, 366.0), ("launcher-search-opened", payload), !preview)
}

#[tauri::command]
pub async fn open_cloud_drive_status(window: WebviewWindow, x: f64, y: f64, provider: String,
    name: String, url: String, folder: Option<String>) -> Result<(), String> {
    if !window.label().starts_with("dock-") { return Err("ドックから実行してください".into()); }
    show_data_panel_with_payload(&window, (x, y), "cloud-drive", "SpanDock クラウド",
        (570.0, if provider == "dropbox" { 555.0 } else { 460.0 }), ("cloud-drive-opened", serde_json::json!({ "provider":provider, "name":name, "url":url, "folder":folder })),true)
}

fn show_data_panel_with_payload(window: &WebviewWindow, anchor: (f64, f64), label: &str,
    title: &str, size: (f64, f64), event: (&str, serde_json::Value), focus: bool) -> Result<(), String> {
    let app=window.app_handle();
    let popup=if let Some(panel)=app.get_webview_window(label){
        panel
    }else{
        begin_panel_load(label)?;
        WebviewWindowBuilder::new(app,label,WebviewUrl::App(format!("{label}.html").into()))
            .title(title).inner_size(size.0,size.1).decorations(false).transparent(true)
            .background_color(tauri::window::Color(0,0,0,0))
            .always_on_top(true).skip_taskbar(true).resizable(false).shadow(false).visible(false).focused(false)
            .initialization_script(CONTENT_READY_SCRIPT)
            .initialization_script(format!("window.__DD_LINUX = {}; window.__DD_MACOS = {};", cfg!(target_os = "linux"), cfg!(target_os = "macos")))
            .disable_drag_drop_handler().build().map_err(|error|error.to_string())?
    };
    place_panel(window,&popup,Some(anchor),size.0,size.1,label=="clock-popup")?;
    reveal_local_panel(&popup,Some(event),focus)
}

#[tauri::command]
pub async fn open_sns_panel(window: WebviewWindow, x: f64, y: f64, platform: String, authorize: Option<bool>) -> Result<(), String> {
    if !matches!(platform.as_str(),"all"|"x"|"youtube"|"instagram") {
        return Err("未対応のSNSです".into());
    }
    let app=window.app_handle();
    let show_auth=authorize.unwrap_or(false);
    let height=374.0;
    let label=format!("sns-{platform}");
    let popup=if let Some(panel)=app.get_webview_window(&label){
        panel
    }else{
        begin_panel_load(&label)?;
        WebviewWindowBuilder::new(app,label,WebviewUrl::App("sns.html".into()))
            .title("SpanDock SNS").inner_size(450.0,height).decorations(false).transparent(true)
            .background_color(tauri::window::Color(0,0,0,0))
            .always_on_top(true).skip_taskbar(true).resizable(false).shadow(false).visible(false).focused(false)
            .initialization_script(CONTENT_READY_SCRIPT)
            .initialization_script(format!("window.__DD_SNS_SCOPE = {platform:?}; window.__DD_SNS_AUTH_OPEN = {show_auth};"))
            .disable_drag_drop_handler().build().map_err(|error|error.to_string())?
    };
    for (name,other) in app.webview_windows(){
        if name.starts_with("sns-")&&name!=popup.label(){
            if let Ok(mut loads)=panel_loads().lock(){
                if let Some(load)=loads.get_mut(&name){load.pending=None;}
            }
            let _=other.hide();
        }
    }
    place(&window,&popup,Some((x,y)),450.0,height)?;
    reveal_local_panel(&popup,Some(("sns-panel-opened",show_auth.into())),true)
}

pub(crate) fn place(owner: &WebviewWindow, popup: &WebviewWindow, anchor: Option<(f64, f64)>, width: f64, height: f64) -> Result<(), String> {
    place_panel(owner,popup,anchor,width,height,false)
}

fn place_panel(owner: &WebviewWindow, popup: &WebviewWindow, anchor: Option<(f64, f64)>, width: f64, height: f64, centered: bool) -> Result<(), String> {
    let app = owner.app_handle();
    #[cfg(target_os = "macos")]
    let cursor = if let Some((x, y)) = anchor {
        let scale = owner.scale_factor().map_err(|error| error.to_string())?;
        let position = owner.outer_position().map_err(|error| error.to_string())?
            .to_logical::<f64>(scale);
        tauri::LogicalPosition::new(position.x + x, position.y + y)
    } else {
        crate::dock_region::desktop_cursor(app).map_err(|error| error.to_string())?
    };
    #[cfg(not(target_os = "macos"))]
    let cursor = if let Some((x, y)) = anchor {
        let position = owner.outer_position().map_err(|error| error.to_string())?;
        let scale = owner.scale_factor().map_err(|error| error.to_string())?;
        PhysicalPosition::new(f64::from(position.x) + x * scale, f64::from(position.y) + y * scale)
    } else {
        app.cursor_position().map_err(|error| error.to_string())?
    };
    let monitor=app.monitor_from_point(cursor.x,cursor.y).map_err(|e|e.to_string())?
        .or(app.primary_monitor().map_err(|e|e.to_string())?);
    if let Some(monitor)=monitor {
        let scale=monitor.scale_factor();
        #[cfg(target_os = "macos")]
        let cursor=cursor.to_physical::<f64>(scale);
        let area=monitor.work_area();
        let padding=(8.0*scale).round()as i32;
        let gap=padding*2;
        let origin=PhysicalPosition::new(area.position.x+padding,area.position.y+padding);
        let usable_width=(area.size.width as i32-gap).max(1);
        let usable_height=(area.size.height as i32-gap).max(1);
        let w=((width*scale).round()as i32).clamp(1,usable_width);
        let h=((height*scale).round()as i32).clamp(1,usable_height);
        let left = cursor.x as i32 - if anchor.is_some() { w / 2 } else { 0 };
        let x=left.clamp(origin.x,origin.x+usable_width-w);
        let proposed=if cursor.y as i32-origin.y<h+gap {cursor.y as i32+gap}else{cursor.y as i32-h-gap};
        let y=proposed.clamp(origin.y,origin.y+usable_height-h);
        let position=if centered {
            PhysicalPosition::new(origin.x+(usable_width-w)/2,origin.y+(usable_height-h)/2)
        } else {
            PhysicalPosition::new(x,y)
        };
        #[cfg(target_os = "macos")]
        crate::set_screen_geometry(popup, position, PhysicalSize::new(w as u32,h as u32), scale)
            .map_err(|error| error.to_string())?;
        #[cfg(not(target_os = "macos"))]
        {
            popup.set_position(position).map_err(|error| error.to_string())?;
            popup.set_size(PhysicalSize::new(w as u32,h as u32)).map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}
#[tauri::command]
pub fn get_widget_menu() -> Result<Popup,String> { state().lock().map(|s|s.clone()).map_err(|e|e.to_string()) }
#[tauri::command]
pub async fn select_widget_menu(window: WebviewWindow, generation: u64, id: String) -> Result<(),String> {
    if window.label()!="widget-menu" { return Err("操作メニューから選択してください".into()); }
    let owner={
        let mut state=state().lock().map_err(|e|e.to_string())?;
        if state.generation!=generation || !state.items.iter().any(|item|item.id==id) {return Err("メニューが更新されました".into());}
        let owner=state.owner.clone();state.items.clear();owner
    };
    let _=window.hide();
    #[cfg(windows)]
    if id=="recycle-open" || id=="recycle-empty" {
        let result=tauri::async_runtime::spawn_blocking(move || {
            if id=="recycle-empty" {crate::native_widgets::empty_recycle_bin()} else {crate::launch_target("shell:RecycleBinFolder".into())}
        }).await.map_err(|e|e.to_string())?;
        let _=window.app_handle().emit("recycle-bin-changed",result.err());
        return Ok(());
    }
    #[cfg(windows)]
    if matches!(id.as_str(),"recycle-mini-browser"|"recycle-center-pin") {
        return window.app_handle().emit_to(owner,&id,()).map_err(|e|e.to_string());
    }
    window.app_handle().emit_to(owner,"widget-menu-action",id).map_err(|e|e.to_string())
}
