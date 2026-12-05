use serde::Serialize;
use serde_json::{json, Value};
use std::{
    env, fs,
    io::{self, Read, Write},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

#[cfg(windows)]
use std::{os::windows::process::CommandExt, process::Command};

const HOST: &str = "com.dualdock.usage";
const ORIGIN: &str = "chrome-extension://lahgieghmblkoogjjjmnmpgobojgjnoh/";

fn user_home() -> Result<PathBuf, String> {
    env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from).filter(|path| path.is_absolute())
        .ok_or_else(|| "ユーザーフォルダーを取得できませんでした。".into())
}

pub(crate) fn write_atomic(path: &Path, data: &[u8]) -> io::Result<()> {
    let nonce = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
    let temp = path.with_extension(format!("{}.{}.tmp", std::process::id(), nonce));
    fs::create_dir_all(path.parent().unwrap())?;
    let result = fs::write(&temp, data).and_then(|()| fs::rename(&temp, path));
    if result.is_err() { let _ = fs::remove_file(temp); }
    result
}

fn write_json(path: &Path, value: &Value) -> Result<(), String> {
    let data = serde_json::to_vec_pretty(value).map_err(|e| e.to_string())?;
    write_atomic(path, &data).map_err(|e| e.to_string())
}

fn browser_snapshot(message: &Value) -> Option<(&'static str, Value)> {
    let (file, scopes): (_, &[_]) = match message["provider"].as_str()? {
        "gemini-web" => ("gemini-web-usage.json", &["plan", "weekly"]),
        "muse" => ("muse-usage.json", &["weekly"]),
        "claude-web" => ("claude-web-usage.json", &["five_hour", "seven_day"]),
        _ => return None,
    };
    let incoming = message["rows"].as_array()?;
    if incoming.len() > scopes.len() { return None; }
    let rows: Vec<_> = scopes.iter().filter_map(|scope| {
        let row = incoming.iter().find(|row| row["scope"].as_str() == Some(*scope))?;
        let used = crate::ai_usage::number(&row["used_percent"])?;
        let reset = row["reset_iso"].as_str().filter(|s| s.len() <= 35 && s.contains('T')
            && s.bytes().all(|b| b.is_ascii_digit() || b"-:T.Z+".contains(&b)));
        Some(json!({ "scope":scope, "used_percent":used, "reset_iso":reset }))
    }).collect();
    (!rows.is_empty()).then(|| (file, json!({ "rows":rows, "observed_at":crate::ai_usage::observed_now() })))
}

pub(crate) fn record_browser_snapshot(provider: &str, rows_json: &str) -> bool {
    if rows_json.len() > 4096 { return false; }
    let Ok(rows) = serde_json::from_str::<Value>(rows_json) else { return false };
    save_browser_snapshot(&json!({"provider":provider,"rows":rows})).is_some()
}

fn save_browser_snapshot(message: &Value) -> Option<()> {
    let (file, snapshot) = browser_snapshot(message)?;
    write_json(&user_home().ok()?.join(".dualdock").join(file), &snapshot).ok()
}

fn receive_browser() -> Option<()> {
    let mut input = io::stdin().lock();
    let mut header = [0; 4];
    input.read_exact(&mut header).ok()?;
    let size = u32::from_le_bytes(header) as usize;
    if !(1..=8192).contains(&size) { return None; }
    let mut body = vec![0; size];
    input.read_exact(&mut body).ok()?;
    save_browser_snapshot(&serde_json::from_slice(&body).ok()?)
}

fn record_claude() -> Option<String> {
    let mut body = Vec::new();
    io::stdin().take(65537).read_to_end(&mut body).ok()?;
    if body.len() > 65536 { return None; }
    let input: Value = serde_json::from_slice(&body).ok()?;
    let mut limits = serde_json::Map::new();
    let mut display = Vec::new();
    for (scope, label) in [("five_hour", "5時間"), ("seven_day", "週間")] {
        let window = &input["rate_limits"][scope];
        let Some(used) = crate::ai_usage::number(&window["used_percentage"]) else { continue };
        limits.insert(scope.into(), json!({"used_percentage":used, "resets_at":window["resets_at"].as_i64()}));
        display.push(format!("{label} 残り {:.0}%", 100.0 - used));
    }
    if limits.is_empty() { return None; }
    let file = user_home().ok()?.join(r".dualdock\claude-usage.json");
    write_json(&file, &json!({"rate_limits":limits, "observed_at":crate::ai_usage::observed_now()})).ok()?;
    Some(display.join(" | "))
}

pub fn helper_entry() -> bool {
    let arg = env::args().nth(1);
    match arg.as_deref() {
        Some("--claude-statusline") => {
            if let Some(line) = record_claude() { println!("{line}"); }
            true
        }
        Some(origin) if origin.starts_with("chrome-extension://") => {
            if origin == ORIGIN {
                let ok = receive_browser().is_some();
                let reply: &[u8] = if ok { br#"{"ok":true}"# } else { br#"{"ok":false}"# };
                let mut output = io::stdout().lock();
                let _ = output.write_all(&(reply.len() as u32).to_le_bytes())
                    .and_then(|()| output.write_all(reply)).and_then(|()| output.flush());
            }
            true
        }
        _ => false,
    }
}

#[cfg(windows)]
fn prepare_browser() -> Result<String, String> {
    let root = user_home()?.join(r".dualdock\browser-usage");
    let extension = root.join("extension");
    macro_rules! asset {
        ($name:literal) => {
            ($name, include_bytes!(concat!("../../bridge/browser-usage/", $name)).as_slice())
        };
    }
    for (name, data) in [asset!("manifest.json"), asset!("background.js"),
        asset!("gemini-reader.js"), asset!("muse-reader.js"), asset!("claude-reader.js")] {
        write_atomic(&extension.join(name), data).map_err(|e| e.to_string())?;
    }
    let manifest = root.join(format!("{HOST}.json"));
    let exe = env::current_exe().map_err(|e| e.to_string())?;
    write_json(&manifest, &json!({
        "name":HOST, "description":"SpanDock Usage Bridge",
        "path":exe, "type":"stdio", "allowed_origins":[ORIGIN]
    }))?;
    // Use the system registry utility by absolute path, with no shell interpolation.
    let reg = env::var_os("SystemRoot").map(PathBuf::from).ok_or("Windowsの場所を取得できませんでした。")?
        .join(r"System32\reg.exe");
    for browser in [r"Microsoft\Edge", r"Google\Chrome"] {
        let key = format!(r"HKCU\Software\{browser}\NativeMessagingHosts\{HOST}");
        let result = Command::new(&reg).creation_flags(0x0800_0000)
            .args(["add", &key, "/ve", "/t", "REG_SZ", "/d"]).arg(&manifest).arg("/f")
            .status().map_err(|e| e.to_string())?;
        if !result.success() { return Err(format!("{browser} の連携先を登録できませんでした。")); }
    }
    let path = extension.to_string_lossy().into_owned();
    crate::launch_target(path.clone())?;
    Ok(path)
}

#[cfg(windows)]
#[tauri::command]
pub async fn prepare_browser_usage() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(prepare_browser).await.map_err(|e| e.to_string())?
}

#[derive(Serialize)]
pub struct ClaudeSetup {
    configured: bool,
    command: String,
}

fn configure_claude() -> Result<ClaudeSetup, String> {
    let home = user_home()?;
    let directory = env::var_os("CLAUDE_CONFIG_DIR").map(PathBuf::from)
        .filter(|path| path.is_absolute()).unwrap_or_else(|| home.join(".claude"));
    let settings = directory.join("settings.json");
    let path = env::current_exe().map_err(|e| e.to_string())?.to_string_lossy().replace('\\', "/");
    if path.contains(['"', '$', '`', '%', '!', '\r', '\n']) {
        return Err("SpanDockを記号の少ないパスに置いてから連携を設定してください。".into());
    }
    let command = format!(r#""{path}" --claude-statusline"#);
    let original = match fs::read_to_string(&settings) {
        Ok(text) => Some(text),
        Err(e) if e.kind() == io::ErrorKind::NotFound => None,
        Err(e) => return Err(e.to_string()),
    };
    let mut document: Value = match &original {
        Some(text) => serde_json::from_str(text.trim_start_matches('\u{feff}'))
            .map_err(|_| "Claude Code の設定ファイルを解析できませんでした。")?,
        None => json!({}),
    };
    let object = document.as_object_mut().ok_or("Claude Code の設定形式を確認してください。")?;
    if let Some(current) = object.get("statusLine") {
        if current["command"] == command { return Ok(ClaudeSetup { configured: true, command }); }
        if !current.is_null() && !current["command"].as_str().is_some_and(|c| c.ends_with("\" --claude-statusline")) {
            return Ok(ClaudeSetup { configured: false, command });
        }
    }
    if let Some(text) = original {
        let nonce = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
        write_atomic(&directory.join(format!("settings.dualdock.{nonce}.bak")), text.as_bytes()).map_err(|e| e.to_string())?;
    }
    object.insert("statusLine".into(), json!({ "type":"command", "command":command }));
    write_json(&settings, &document)?;
    Ok(ClaudeSetup { configured: true, command })
}

#[cfg(windows)]
pub(crate) fn migrate_executable_references() -> Result<(), String> {
    let home = user_home()?;
    let current = env::current_exe().map_err(|error| error.to_string())?;
    if current.file_name().and_then(|name| name.to_str()) != Some("SpanDock.exe") { return Ok(()); }
    let old = current.with_file_name("dualdock.exe");
    let manifest = home.join(r".dualdock\browser-usage").join(format!("{HOST}.json"));
    if let Ok(bytes) = fs::read(&manifest) {
        if let Ok(mut value) = serde_json::from_slice::<Value>(&bytes) {
            if value["path"].as_str().is_some_and(|path| path.eq_ignore_ascii_case(&old.to_string_lossy())) {
                value["path"] = json!(current);
                write_json(&manifest, &value)?;
            }
        }
    }
    let directory = env::var_os("CLAUDE_CONFIG_DIR").map(PathBuf::from)
        .filter(|path| path.is_absolute()).unwrap_or_else(|| home.join(".claude"));
    let settings = directory.join("settings.json");
    if let Ok(text) = fs::read_to_string(settings) {
        if let Ok(value) = serde_json::from_str::<Value>(text.trim_start_matches('\u{feff}')) {
            let command = format!(r#""{}" --claude-statusline"#, old.to_string_lossy().replace('\\', "/"));
            if value["statusLine"]["command"] == command { configure_claude()?; }
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn configure_claude_usage() -> Result<ClaudeSetup, String> {
    tauri::async_runtime::spawn_blocking(configure_claude).await.map_err(|e| e.to_string())?
}
