use std::{ffi::OsStr, fs, path::{Path, PathBuf}, sync::OnceLock, time::Duration};
use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};
use windows::Win32::UI::{
    Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO},
    Shell::SHQueryUserNotificationState,
    WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId, SystemParametersInfoW,
        SPI_SETDESKWALLPAPER, SPIF_SENDCHANGE, SPIF_UPDATEINIFILE},
};

#[tauri::command]
pub fn sample_screen_time() -> Option<String> {
    #[link(name = "kernel32")]
    extern "system" { fn GetTickCount() -> u32; }
    let mut input = LASTINPUTINFO { cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32, ..Default::default() };
    let mut pid = 0;
    unsafe {
        if !GetLastInputInfo(&mut input).as_bool() || GetTickCount().wrapping_sub(input.dwTime) > 90_000 {
            return None;
        }
        GetWindowThreadProcessId(GetForegroundWindow(), Some(&mut pid));
        if pid == 0 || pid == std::process::id() { return None; }
        let (path, _) = crate::app_windows::process_info(pid)?;
        Path::new(&path).file_stem()?.to_str().map(str::to_owned)
    }
}

#[tauri::command]
pub fn notification_availability() -> Result<i32, String> {
    unsafe { SHQueryUserNotificationState() }.map(|state| state.0).map_err(|error| error.to_string())
}

#[derive(Serialize)]
pub struct NasStorage { available: u64, total: u64 }

#[tauri::command]
pub async fn get_nas_storage(path: String) -> Result<NasStorage, String> {
    tauri::async_runtime::spawn_blocking(move || {
        use windows::{core::PCWSTR, Win32::Storage::FileSystem::{GetDiskFreeSpaceExW, GetDriveTypeW}};
        let raw = path.trim().trim_end_matches('\\');
        let drive = raw.as_bytes();
        let mapped = drive.len() == 2 && drive[0].is_ascii_alphabetic() && drive[1] == b':';
        let valid_component = |value: &str| !value.is_empty() && value != "." && value != ".." &&
            !value.chars().any(|c| c.is_control() || "/:?*\"<>|".contains(c));
        let unc = raw.strip_prefix("\\\\").is_some_and(|value| {
            let parts: Vec<_> = value.split('\\').collect();
            parts.len() == 2 && parts.iter().all(|value| valid_component(value))
        });
        if !mapped && !unc { return Err("共有フォルダーまたはネットワークドライブを指定してください".into()); }
        let wide: Vec<u16> = raw.encode_utf16().chain(['\\' as u16, 0]).collect();
        let root = PCWSTR::from_raw(wide.as_ptr());
        const DRIVE_REMOTE: u32 = 4;
        if mapped && unsafe { GetDriveTypeW(root) } != DRIVE_REMOTE {
            return Err("Windowsでネットワークドライブを割り当ててください".into());
        }
        let mut available = 0;
        let mut total = 0;
        unsafe { GetDiskFreeSpaceExW(root, Some(&mut available), Some(&mut total), None) }
            .map_err(|error| error.to_string())?;
        Ok(NasStorage { available, total })
    }).await.map_err(|error| error.to_string())?
}

#[derive(serde::Deserialize, Serialize)]
pub struct NasCandidate {
    name: String,
    path: String,
    kind: String,
}

#[tauri::command]
pub async fn discover_nas(host: Option<String>, mapped_only: Option<bool>) -> Result<Vec<NasCandidate>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        use std::{io::Read, os::windows::process::CommandExt, process::{Command, Stdio}, time::Instant};

        fn valid_host(host: &str) -> bool {
            !host.is_empty() && host.len() <= 253 && host.split('.').all(|label|
                !label.is_empty() && label.len() <= 63 &&
                label.as_bytes()[0].is_ascii_alphanumeric() &&
                label.as_bytes()[label.len() - 1].is_ascii_alphanumeric() &&
                label.bytes().all(|ch| ch.is_ascii_alphanumeric() || ch == b'-' || ch == b'_'))
        }

        let host = host.as_deref().unwrap_or_default();
        if !host.is_empty() && !valid_host(host) { return Err("NASの機器名が無効です".into()); }
        let powershell = PathBuf::from(std::env::var_os("SystemRoot").ok_or("Windowsフォルダーを取得できません")?)
            .join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
        let script = r#"
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$items = @(
    if ($env:DD_NAS_HOST) {
        $server = '\\' + $env:DD_NAS_HOST
        $folder = (New-Object -ComObject Shell.Application).NameSpace($server)
        if ($folder) {
            $folder.Items() | Where-Object { $_.IsFolder -and $_.Name -notlike '*$' } | Select-Object -First 16 | ForEach-Object {
                @{name=$_.Name;path=$_.Path;kind='share'}
            }
        }
    } else {
        Get-SmbMapping -ErrorAction SilentlyContinue | Where-Object RemotePath | Select-Object -First 12 | ForEach-Object {
            $name = if ($_.LocalPath) { $_.LocalPath + '  ' + $_.RemotePath } else { $_.RemotePath }
            @{name=$name;path=$_.RemotePath;kind='mapped'}
        }
        if ($env:DD_NAS_MAPPED_ONLY -ne '1') {
            $network = (New-Object -ComObject Shell.Application).NameSpace(18)
            if ($network) {
                $network.Items() | Where-Object { $_.Path -match '^\\\\[^\\]+$' } | Select-Object -First 16 | ForEach-Object {
                    @{name=$_.Name;path=$_.Path.TrimStart('\');kind='host'}
                }
            }
        }
    }
)
ConvertTo-Json -InputObject $items -Compress
"#;
        let mut child = Command::new(powershell).args(["-NoProfile", "-NonInteractive", "-Command", script])
            .env("DD_NAS_HOST", host)
            .env("DD_NAS_MAPPED_ONLY", if mapped_only.unwrap_or(false) { "1" } else { "0" })
            .creation_flags(0x0800_0000).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null())
            .spawn().map_err(|error| error.to_string())?;
        let mut stdout = child.stdout.take().expect("piped NAS discovery output");
        let reader = std::thread::spawn(move || {
            let mut bytes = Vec::new();
            stdout.read_to_end(&mut bytes)?;
            Ok::<_, std::io::Error>(bytes)
        });
        let deadline = Instant::now() + Duration::from_secs(12);
        loop {
            match child.try_wait() {
                Ok(Some(status)) if status.success() => break,
                Ok(Some(_)) => return Err("Windowsのネットワーク一覧を取得できません".into()),
                Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(50)),
                _ => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err("ネットワーク検索がタイムアウトしました".into());
                }
            }
        }
        let output = reader.join().map_err(|_| "ネットワーク一覧の読み取りが中断されました")?
            .map_err(|error| error.to_string())?;
        let mut candidates: Vec<NasCandidate> = serde_json::from_slice(&output).map_err(|error| error.to_string())?;
        candidates.retain(|item| {
            if item.kind == "host" { return valid_host(&item.path); }
            let Some((server, share)) = item.path.strip_prefix("\\\\").and_then(|path| path.split_once('\\')) else { return false; };
            valid_host(server) && (host.is_empty() || host.eq_ignore_ascii_case(server)) &&
                !share.is_empty() && share != "." && share != ".." &&
                !share.chars().any(|c| c.is_control() || "\\/:?*\"<>|".contains(c))
        });
        Ok(candidates)
    }).await.map_err(|error| error.to_string())?
}

#[derive(Clone, Serialize)]
pub struct LocalEntry { name: String, path: String }

fn extension_is(path: &Path, allowed: &[&str]) -> bool {
    path.extension().is_some_and(|extension| allowed.iter().any(|kind| extension.eq_ignore_ascii_case(OsStr::new(kind))))
}

fn entries(dir: &Path, extensions: &[&str], depth: u8, output: &mut Vec<PathBuf>) -> std::io::Result<()> {
    for entry in fs::read_dir(dir)?.filter_map(Result::ok) {
        let path = entry.path();
        if let Ok(kind) = entry.file_type() {
            if kind.is_file() && extension_is(&path, extensions) {
                output.push(path);
            } else if kind.is_dir() && depth != 0 {
                let _ = entries(&path, extensions, depth - 1, output);
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn cloud_drive_folders(window: tauri::WebviewWindow) -> Result<std::collections::HashMap<&'static str, String>, String> {
    if !window.label().starts_with("dock-") { return Err("ドックから実行してください".into()); }
    tauri::async_runtime::spawn_blocking(|| {
        let mut folders = std::collections::HashMap::new();
        let home = std::env::var_os("USERPROFILE").map(PathBuf::from);
        let home_dir = |name: &str| home.as_ref().map(|root| root.join(name));
        let env_dir = |name: &str| std::env::var_os(name).map(PathBuf::from);
        let mut register = |provider, directories: Vec<PathBuf>| {
            if let Some(path) = directories.into_iter().find(|path| path.is_absolute() && path.is_dir()) {
                folders.insert(provider, path.to_string_lossy().into_owned());
            }
        };

        let mut dropbox = Vec::new();
        for app_data in ["LOCALAPPDATA", "APPDATA"].into_iter().filter_map(env_dir) {
            let path = app_data.join(r"Dropbox\info.json");
            if let Ok(bytes) = fs::read(path) {
                if let Ok(info) = serde_json::from_slice::<Value>(&bytes) {
                    dropbox.extend(["personal", "business"].into_iter()
                        .filter_map(|kind| info[kind]["path"].as_str().map(PathBuf::from)));
                }
            }
        }
        dropbox.extend(home_dir("Dropbox"));
        register("dropbox", dropbox);

        let mut onedrive: Vec<_> = ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"]
            .into_iter().filter_map(env_dir).collect();
        onedrive.extend(home_dir("OneDrive"));
        register("onedrive", onedrive);
        register("icloud-drive", home_dir("iCloudDrive").into_iter().collect());
        register("box", home_dir("Box").into_iter().collect());

        let mut google: Vec<_> = home_dir("Google Drive").into_iter().collect();
        let disks = sysinfo::Disks::new_with_refreshed_list();
        for disk in disks.list() {
            google.extend(["My Drive", "マイドライブ"].into_iter().map(|name| disk.mount_point().join(name)));
        }
        register("google-drive", google);
        folders
    }).await.map_err(|error| error.to_string())
}

#[derive(Clone, Serialize)]
struct FileSearchUpdate {
    request: u32,
    matches: Vec<LocalEntry>,
    done: bool,
    limit_reached: bool,
}

static FILE_SEARCH_REVISION: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

#[tauri::command]
pub fn cancel_pc_search(window: tauri::WebviewWindow) {
    if window.label() == "launcher-search" {
        FILE_SEARCH_REVISION.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    }
}

#[tauri::command]
pub fn search_pc_files(window: tauri::WebviewWindow, query: String, request: u32) -> Result<(), String> {
    use std::sync::atomic::Ordering;
    if window.label() != "launcher-search" { return Err("検索画面から実行してください".into()); }
    if query.trim().chars().count() < 2 || query.len() > 400 { return Err("検索語は2文字以上400バイト以内です".into()); }
    let words: Vec<String> = query.split_whitespace().map(str::to_lowercase).collect();
    let revision = FILE_SEARCH_REVISION.fetch_add(1, Ordering::Relaxed).wrapping_add(1);
    tauri::async_runtime::spawn_blocking(move || scan_pc_files(&window, revision, request, &words));
    Ok(())
}

fn scan_pc_files(window: &tauri::WebviewWindow, revision: u64, request: u32, words: &[String]) {
    use std::{collections::{HashSet, VecDeque}, os::windows::fs::MetadataExt, sync::atomic::Ordering, time::Instant};
    use tauri::Emitter;
    use windows::{core::PCWSTR, Win32::Storage::FileSystem::GetDriveTypeW};
    const LIMIT: usize = 40;
    const DRIVE_FIXED: u32 = 3;
    const REPARSE_POINT: u32 = 0x400;
    let is_current = || FILE_SEARCH_REVISION.load(Ordering::Relaxed) == revision;
    let fixed_drive = |root: &Path| {
        let name: Vec<u16> = root.to_string_lossy().encode_utf16().chain(Some(0)).collect();
        unsafe { GetDriveTypeW(PCWSTR(name.as_ptr())) == DRIVE_FIXED }
    };
    let safe_dir = |path: &Path| {
        fs::symlink_metadata(path).is_ok_and(|info| info.is_dir() && info.file_attributes() & REPARSE_POINT == 0)
    };

    let mut queue = VecDeque::new();
    if let Some(home) = std::env::var_os("USERPROFILE").map(PathBuf::from) {
        if home.ancestors().last().is_some_and(fixed_drive) {
            queue.extend(["Desktop", "Documents", "Downloads"].into_iter()
                .map(|name| home.join(name)).filter(|path| safe_dir(path)));
        }
    }
    let priority: HashSet<_> = queue.iter().map(|path| path.to_string_lossy().to_lowercase()).collect();
    queue.extend((b'A'..=b'Z').map(|letter| PathBuf::from(format!("{}:{}", letter as char, char::from(92))))
        .filter(|root| fixed_drive(root)));

    let mut matches = Vec::new();
    let mut reported_at = Instant::now();
    'scan: while let Some(dir) = queue.pop_front() {
        if !is_current() { return; }
        let Ok(entries) = fs::read_dir(dir) else { continue; };
        for entry in entries.filter_map(Result::ok) {
            if !is_current() { return; }
            let name = entry.file_name().to_string_lossy().into_owned();
            let path = entry.path();
            let Ok(kind) = entry.file_type() else { continue; };
            if kind.is_dir() && safe_dir(&path) && !priority.contains(&path.to_string_lossy().to_lowercase()) {
                queue.push_back(path.clone());
            }
            let label = name.to_lowercase();
            if (kind.is_dir() || kind.is_file()) && words.iter().all(|word| label.contains(word)) {
                matches.push(LocalEntry { name, path: path.to_string_lossy().into_owned() });
                if matches.len() == LIMIT { break 'scan; }
                if matches.len() == 1 || reported_at.elapsed() >= Duration::from_millis(160) {
                    reported_at = Instant::now();
                    let _ = window.emit("pc-file-search", FileSearchUpdate { request,
                        matches: matches.clone(), done: false, limit_reached: false });
                }
            }
        }
    }
    if is_current() {
        let limit_reached=matches.len()==LIMIT;
        let _ = window.emit("pc-file-search", FileSearchUpdate { request, matches, done: true, limit_reached });
    }
}

fn start_menu_shortcuts(app: &AppHandle) -> Vec<PathBuf> {
    let roots = [app.path().data_dir().ok(), std::env::var_os("ProgramData").map(PathBuf::from)];
    let mut shortcuts = Vec::new();
    for root in roots.into_iter().flatten() {
        let _ = entries(&root.join(r"Microsoft\Windows\Start Menu\Programs"), &["lnk"], 5, &mut shortcuts);
    }
    shortcuts
}

#[derive(Serialize)]
pub struct CloudClient {
    running: bool,
    shortcut: Option<String>,
}

#[tauri::command]
pub async fn cloud_drive_client(window: tauri::WebviewWindow, provider: String) -> Result<Option<CloudClient>, String> {
    if window.label() != "cloud-drive" { return Err("クラウドの詳細から実行してください".into()); }
    let (names, executables): (&[&str], &[&str]) = match provider.as_str() {
        "dropbox" => (&["Dropbox"], &["Dropbox.exe"]),
        "onedrive" => (&["OneDrive", "Microsoft OneDrive"], &["OneDrive.exe"]),
        "google-drive" => (&["Google Drive", "Google ドライブ"], &["GoogleDriveFS.exe"]),
        "icloud-drive" => (&["iCloud"], &["iCloudDrive.exe", "iCloud.exe"]),
        "box" => (&["Box", "Box Drive"], &["Box.exe", "BoxDrive.exe"]),
        "amazon-photos" => (&["Amazon Photos", "Amazonフォト"], &["Amazon Photos.exe", "AmazonPhotos.exe", "AmazonPhotosDesktop.exe"]),
        _ => return Ok(None),
    };
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let shortcut = start_menu_shortcuts(&app).into_iter().find(|path| {
            path.file_stem().is_some_and(|stem| names.iter().any(|name| stem.eq_ignore_ascii_case(OsStr::new(name))))
        }).map(|path| path.to_string_lossy().into_owned());
        let mut system = sysinfo::System::new();
        system.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
        let running = system.processes().values().any(|process| {
            executables.iter().any(|name| process.name().eq_ignore_ascii_case(OsStr::new(name)))
        });
        Some(CloudClient { running, shortcut })
    }).await.map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn list_start_menu_apps(window: tauri::WebviewWindow) -> Result<Vec<LocalEntry>, String> {
    if !matches!(window.label(), "launcher-search" | "start-menu") {
        return Err("スタートまたは検索画面から実行してください".into());
    }
    let app=window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut items: Vec<_> = start_menu_shortcuts(&app).into_iter().filter_map(|shortcut| {
            let name = shortcut.file_stem()?.to_string_lossy().into_owned();
            Some(LocalEntry { name, path: shortcut.to_string_lossy().into_owned() })
        }).collect();
        items.sort_by(|first, second| first.name.to_lowercase().cmp(&second.name.to_lowercase()));
        Ok(items)
    }).await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn open_ugreen_client(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        fn is_client(name: &str) -> bool {
            let key: String = name.chars().filter(|ch| ch.is_alphanumeric())
                .flat_map(char::to_lowercase).collect();
            matches!(key.as_str(), "ugreennas" | "ugreennasclient" | "ugnas" | "绿联云" | "綠聯雲")
        }

        for window in crate::app_windows::snapshot() {
            if Path::new(&window.process).file_stem().and_then(OsStr::to_str).is_some_and(is_client)
                && crate::app_windows::activate(window.id).is_ok()
            {
                return Ok(());
            }
        }

        for shortcut in start_menu_shortcuts(&app).into_iter().filter(|item|
            item.file_stem().and_then(OsStr::to_str).is_some_and(is_client))
        {
            if crate::launch_target(shortcut.to_string_lossy().into_owned()).is_ok() { return Ok(()); }
        }

        for root in ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"].into_iter().filter_map(std::env::var_os) {
            let client = PathBuf::from(root).join(r"UGREEN NAS\UGREEN NAS.exe");
            if client.is_file() && crate::launch_target(client.to_string_lossy().into_owned()).is_ok() { return Ok(()); }
        }
        Err("WindowsでUGREEN NAS公式クライアントが見つかりません".into())
    }).await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn list_widget_files(app: AppHandle, kind: String, folder: Option<String>) -> Result<Vec<LocalEntry>, String> {
    let (dir, extensions, depth, order_recent) = match kind.as_str() {
        "recent" => (app.path().data_dir().map_err(|error| error.to_string())?.join(r"Microsoft\Windows\Recent"), &["lnk"][..], 0, true),
        "wallpaper" => {
            let windows = std::env::var_os("WINDIR").map(PathBuf::from).ok_or("Windowsフォルダーを取得できません")?;
            let dir = folder.filter(|folder| !folder.is_empty()).map(PathBuf::from).unwrap_or(windows.join(r"Web\Wallpaper"));
            if !dir.is_absolute() { return Err("フォルダーの絶対パスを指定してください".into()); }
            (dir, &["jpg", "jpeg", "png", "bmp"][..], 1, false)
        }
        _ => return Err("未対応のファイル一覧です".into()),
    };
    tauri::async_runtime::spawn_blocking(move || {
        let mut paths = Vec::new();
        match entries(&dir, extensions, depth, &mut paths) {
            Err(error) if error.kind() == std::io::ErrorKind::NotFound && order_recent => return Ok(vec![]),
            Err(error) => return Err(error.to_string()),
            Ok(()) => {}
        }
        if order_recent {
            paths.sort_by_cached_key(|path| std::cmp::Reverse(path.metadata().and_then(|data| data.modified()).ok()));
        } else { paths.sort(); }
        Ok(paths.into_iter().take(20).filter_map(|path| Some(LocalEntry {
            name: path.file_stem()?.to_string_lossy().into_owned(),
            path: path.to_str()?.to_owned(),
        })).collect())
    }).await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub fn set_widget_wallpaper(path: String) -> Result<(), String> {
    let file = Path::new(&path);
    if !file.is_absolute() || !file.is_file() || !extension_is(file, &["jpg", "jpeg", "png", "bmp"]) {
        return Err("壁紙の画像を開けません".into());
    }
    let wide: Vec<u16> = path.encode_utf16().chain(Some(0)).collect();
    unsafe { SystemParametersInfoW(SPI_SETDESKWALLPAPER, 0, Some(wide.as_ptr() as _), SPIF_SENDCHANGE | SPIF_UPDATEINIFILE) }
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn get_widget_feed(app: AppHandle, id: String) -> Result<Option<Value>, String> {
    use std::io::Read;
    if !id.starts_with("x-") || id.len() > 80 || !id.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-') {
        return Err("ウィジェットIDが無効です".into());
    }
    let path = app.path().app_config_dir().map_err(|error| error.to_string())?.join("widget-feeds").join(format!("{id}.json"));
    tauri::async_runtime::spawn_blocking(move || {
        let file = match fs::File::open(path) {
            Ok(file) => file,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(error.to_string()),
        };
        let mut bytes = Vec::new();
        file.take(65_537).read_to_end(&mut bytes).map_err(|error| error.to_string())?;
        if bytes.len() > 65_536 { return Err("フィードが大きすぎます".into()); }
        serde_json::from_slice(&bytes).map(Some).map_err(|_| "フィードは有効なJSONである必要があります".into())
    }).await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn get_widget_service(service: String, account: String, dates: Option<[String; 2]>) -> Result<Option<Value>, String> {
    static HTTP: OnceLock<reqwest::Client> = OnceLock::new();
    let client = HTTP.get_or_init(|| reqwest::Client::builder().user_agent("DualDock/0.2")
        .timeout(Duration::from_secs(12)).redirect(reqwest::redirect::Policy::none()).build().expect("HTTP client"));
    let account = account.trim();
    let has_account = || !account.is_empty() && account.len() <= 240;
    let (mut request, secret) = match service.as_str() {
        "deepseek" => (client.get("https://api.deepseek.com/user/balance"), "DEEPSEEK_API_KEY"),
        "stripe" => (client.get("https://api.stripe.com/v1/charges").query(&[("limit", "50")]), "STRIPE_API_KEY"),
        "polar" => (client.get("https://api.polar.sh/v1/orders/").query(&[("limit", "50")]), "POLAR_ACCESS_TOKEN"),
        "dodo" => (client.get("https://live.dodopayments.com/payments").query(&[("page_size", "50")]), "DODO_PAYMENTS_API_KEY"),
        "paddle" => (client.get("https://api.paddle.com/transactions").query(&[("status", "completed"), ("per_page", "50")]), "PADDLE_API_KEY"),
        "lemon" => (client.get("https://api.lemonsqueezy.com/v1/orders").header("Accept","application/vnd.api+json").query(&[("page[size]", "50")]), "LEMON_SQUEEZY_API_KEY"),
        "gumroad" => (client.get("https://api.gumroad.com/v2/sales"), "GUMROAD_ACCESS_TOKEN"),
        "gmail" => (client.get("https://gmail.googleapis.com/gmail/v1/users/me/labels/INBOX"), "GMAIL_ACCESS_TOKEN"),
        "resend" => (client.get("https://api.resend.com/emails").query(&[("limit","50")]), "RESEND_API_KEY"),
        "supabase" => (client.get("https://api.supabase.com/v1/projects"), "SUPABASE_ACCESS_TOKEN"),
        "datafast" => (client.get("https://datafa.st/api/v1/analytics/timeseries").query(&[("fields","visitors"),("interval","day")]), "DATAFAST_API_KEY"),
        "dub" => (client.get("https://api.dub.co/analytics").query(&[("event","clicks"),("groupBy","count"),("interval","30d")]), "DUB_API_KEY"),
        "linear" => (client.post("https://api.linear.app/graphql").header("Content-Type", "application/json")
            .body(json!({"query":"{ viewer { assignedIssues(first: 10, filter: { state: { type: { nin: [\"completed\",\"canceled\"] } } }) { nodes { identifier title url } pageInfo { hasNextPage } } } }"}).to_string()), "LINEAR_API_KEY"),
        "tiktok" => (client.get("https://open.tiktokapis.com/v2/user/info/").query(&[("fields","display_name,follower_count,likes_count,video_count")]), "TIKTOK_ACCESS_TOKEN"),
        "search-console" if has_account() => {
            let Some([start, end]) = dates else { return Ok(None); };
            let mut url = reqwest::Url::parse("https://www.googleapis.com/webmasters/v3/sites/").expect("static Search Console URL");
            url.path_segments_mut().expect("HTTP URL").pop_if_empty().push(account).push("searchAnalytics").push("query");
            (client.post(url).header("Content-Type","application/json")
                .body(json!({"startDate":start,"endDate":end,"dimensions":["date"],"dataState":"final"}).to_string()), "SEARCH_CONSOLE_ACCESS_TOKEN")
        }
        "plausible" if has_account() => (client.post("https://plausible.io/api/v2/query")
            .header("Content-Type", "application/json").body(json!({"site_id":account,"metrics":["visitors","pageviews"],"date_range":"30d"}).to_string()), "PLAUSIBLE_API_KEY"),
        "alphavantage" if has_account() => (client.get("https://www.alphavantage.co/query")
            .query(&[("function","TIME_SERIES_DAILY"),("symbol",account)]), "ALPHA_VANTAGE_API_KEY"),
        "github" | "github-events" if has_account() && account.len() <= 39 && account.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-') => {
            let suffix = if service == "github-events" { "/events/public?per_page=50" } else { "" };
            (client.get(format!("https://api.github.com/users/{account}{suffix}")), "")
        }
        "shopify" if has_account() && account.ends_with(".myshopify.com") && account[..account.len()-14].bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-') => {
            let query = "{ orders(first: 50, sortKey: CREATED_AT, reverse: true, query: \"financial_status:paid\") { nodes { createdAt currentTotalPriceSet { shopMoney { amount currencyCode } } } } }";
            (client.post(format!("https://{account}/admin/api/2026-10/graphql.json"))
                .header("Content-Type","application/json").body(json!({"query":query}).to_string()), "SHOPIFY_ACCESS_TOKEN")
        }
        "plausible" | "alphavantage" | "github" | "github-events" | "shopify" | "search-console" => return Ok(None),
        _ => return Err("未対応の接続先です".into()),
    };
    if !secret.is_empty() {
        let Ok(token) = std::env::var(secret) else { return Ok(None); };
        let token = token.trim();
        if token.is_empty() { return Ok(None); }
        request = match service.as_str() {
            "alphavantage" => request.query(&[("apikey", token)]),
            "gumroad" => request.query(&[("access_token", token)]),
            "shopify" => request.header("X-Shopify-Access-Token", token),
            "linear" => request.header("Authorization", token),
            _ => request.bearer_auth(token),
        };
    }
    let mut response = request.send().await.map_err(|_| "サービスに接続できません".to_string())?;
    if !response.status().is_success() { return Err(format!("接続先から HTTP {}", response.status().as_u16())); }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "応答を読み込めません".to_string())? {
        if bytes.len() + chunk.len() > 2_000_000 { return Err("応答が大きすぎます".into()); }
        bytes.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&bytes).map(Some).map_err(|_| "接続先の応答形式が異なります".into())
}
#[tauri::command]
pub async fn windows_dropbox_files(window: tauri::WebviewWindow) -> Result<Value,String> {
    use std::os::windows::process::CommandExt;
    if window.label() != "cloud-drive" {return Err("クラウド詳細から開いてください".into());}
    tauri::async_runtime::spawn_blocking(|| {
        let exe=PathBuf::from(std::env::var_os("SystemRoot").ok_or("Windowsフォルダーがありません")?)
            .join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
        let result=std::process::Command::new(exe)
            .args(["-NoProfile","-NonInteractive","-Command",include_str!("dropbox-files.ps1")])
            .creation_flags(0x0800_0000).output().map_err(|e|e.to_string())?;
        if !result.status.success(){return Err("Windows検索からDropboxのファイル一覧を取得できません".into());}
        serde_json::from_slice(&result.stdout).map_err(|e|e.to_string())
    }).await.map_err(|e|e.to_string())?
}
