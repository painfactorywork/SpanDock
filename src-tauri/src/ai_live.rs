use super::{number, UsageRow};
use serde_json::{json, Value};
use std::{
    env, fs,
    io::{BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{Mutex, OnceLock, mpsc},
    time::{Duration, Instant},
};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

struct Reader {
    child: Child,
    messages: mpsc::Receiver<String>,
    deadline: Instant,
}

impl Reader {
    fn start(command: &mut Command) -> Option<Self> {
        #[cfg(windows)]
        command.creation_flags(0x0800_0000);
        let mut child = command
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().ok()?;
        let stdout = child.stdout.take()?;
        let (send, messages) = mpsc::channel();
        std::thread::spawn(move || {
            for line in BufReader::new(stdout.take(1024 * 1024)).lines().map_while(Result::ok) {
                if send.send(line).is_err() { break; }
            }
        });
        Some(Self { child, messages, deadline: Instant::now() + Duration::from_secs(12) })
    }

    fn send(&mut self, request: Value) -> Option<()> {
        writeln!(self.child.stdin.as_mut()?, "{request}").ok()
    }

    fn line(&self) -> Option<String> {
        let time = self.deadline.checked_duration_since(Instant::now())?;
        self.messages.recv_timeout(time).ok()
    }

    fn next(&self, matches: impl Fn(&Value) -> bool) -> Option<Value> {
        loop {
            if let Ok(value) = serde_json::from_str(&self.line()?) {
                if matches(&value) { return Some(value); }
            }
        }
    }

    fn document(&self) -> Option<Value> {
        let mut output = self.line()?;
        while let Ok(line) = self.messages.recv_timeout(
            self.deadline.checked_duration_since(Instant::now())?
        ) {
            output.push('\n');
            output.push_str(&line);
        }
        serde_json::from_str(&output).ok()
    }

    fn reply(&self, id: u64) -> Option<Value> {
        self.next(|value| value["id"].as_u64() == Some(id))?.get("result").cloned()
    }
}

impl Drop for Reader {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn path_dirs() -> Vec<PathBuf> {
    env::var_os("PATH").map(|p| env::split_paths(&p).filter(|p| p.is_absolute()).collect()).unwrap_or_default()
}

fn packaged_exe(root: &Path, names: &[&str], depth: usize, budget: &mut usize) -> Option<PathBuf> {
    for entry in fs::read_dir(root).ok()?.flatten() {
        if *budget == 0 { break; }
        *budget -= 1;
        let Ok(kind) = entry.file_type() else { continue };
        let path = entry.path();
        if kind.is_file() && names.iter().any(|name| entry.file_name() == *name) {
            return Some(path);
        }
        if kind.is_dir() && depth > 0 {
            if let Some(path) = packaged_exe(&path, names, depth - 1, budget) {
                return Some(path);
            }
        }
    }
    None
}

fn codex_cli() -> Option<PathBuf> {
    let mut candidates: Vec<_> = env::var_os("DUALDOCK_CODEX_EXE").map(PathBuf::from).into_iter().collect();
    candidates.extend(path_dirs().into_iter().map(|p| p.join("codex.exe")));
    if let Some(local) = env::var_os("LOCALAPPDATA").map(PathBuf::from) {
        candidates.push(local.join("Programs").join("OpenAI").join("Codex").join("bin").join("codex.exe"));
    }
    if let Some(program_files) = env::var_os("ProgramFiles").map(PathBuf::from) {
        if let Ok(entries) = fs::read_dir(program_files.join("WindowsApps")) {
            let mut packages: Vec<_> = entries.flatten()
                .filter(|entry| entry.file_name().to_string_lossy().starts_with("OpenAI.Codex_"))
                .map(|entry| entry.path().join("app").join("resources").join("codex.exe"))
                .collect();
            packages.sort_unstable_by(|a,b| b.cmp(a));
            candidates.extend(packages);
        }
    }
    candidates.into_iter().find(|path| path.is_absolute() && path.is_file() && path.metadata().is_ok_and(|m| m.len() > 0)).or_else(|| {
        let mut roots = path_dirs();
        roots.extend(["APPDATA", "npm_config_prefix", "PNPM_HOME"].into_iter()
            .filter_map(|name| env::var_os(name).map(PathBuf::from)));
        if let Some(appdata) = env::var_os("APPDATA") { roots.push(PathBuf::from(appdata).join("npm")); }
        let mut roots: Vec<_> = roots.into_iter().map(|path| path.join(r"node_modules\@openai")).collect();
        if let Some(home) = env::var_os("USERPROFILE") { roots.push(PathBuf::from(home).join(r"scoop\apps\codex\current")); }
        if let Some(local) = env::var_os("LOCALAPPDATA").map(PathBuf::from) {
            roots.push(local.join(r"Programs\OpenAI\Codex"));
            roots.push(local.join(r"pnpm\global"));
            if let Ok(entries) = fs::read_dir(local.join(r"Microsoft\WinGet\Packages")) {
                roots.extend(entries.flatten().map(|entry| entry.path()).filter(|path|
                    path.file_name().is_some_and(|name| name.to_string_lossy().starts_with("OpenAI.Codex_"))));
            }
        }
        roots.into_iter().filter(|path| path.is_absolute()).find_map(|path|
            packaged_exe(&path, &["codex.exe", "codex-x86_64-pc-windows-msvc.exe"], 8, &mut 800))
    })
}

#[cfg(windows)]
pub(crate) fn observed_now() -> String {
    use windows::Win32::Foundation::SYSTEMTIME;
    #[link(name = "kernel32")]
    extern "system" { fn GetSystemTime(output: *mut SYSTEMTIME); }
    let mut t = SYSTEMTIME::default();
    unsafe { GetSystemTime(&mut t) };
    format!("{:04}-{:02}-{:02}T{:02}:{:02}:{:02}Z", t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute, t.wSecond)
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
pub(crate) fn observed_now() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
}

fn read_codex(home: &Path) -> Option<Vec<UsageRow>> {
    let mut command = Command::new(codex_cli()?);
    command.args(["app-server", "--listen", "stdio://"]).current_dir(home);
    let mut reader = Reader::start(&mut command)?;
    reader.send(json!({"id":1,"method":"initialize","params":{"clientInfo":{"name":"dualdock","version":env!("CARGO_PKG_VERSION")}}}))?;
    reader.reply(1)?;
    reader.send(json!({"method":"initialized","params":{}}))?;
    reader.send(json!({"id":2,"method":"account/read","params":{"refreshToken":false}}))?;
    if reader.reply(2)?["account"]["type"] != "chatgpt" { return None; }
    reader.send(json!({"id":3,"method":"account/rateLimits/read"}))?;
    Some(codex_quota(&reader.reply(3)?, &observed_now()))
}

fn codex_quota(result: &Value, at: &str) -> Vec<UsageRow> {
    let explicit = &result["rateLimitsByLimitId"]["codex"];
    let limits = if explicit.is_object() { explicit } else { &result["rateLimits"] };
    if limits["limitId"].as_str().is_some_and(|id| id != "codex") { return Vec::new(); }
    ["primary", "secondary"].into_iter().filter_map(|scope| {
        let window = &limits[scope];
        Some(UsageRow {
            provider: "codex".into(), scope: scope.into(), used_percent: number(&window["usedPercent"])?,
            resets_at: window["resetsAt"].as_i64(), reset_iso: None, observed_at: at.into(), source: "Codex App Server".into(),
        })
    }).collect()
}

fn gemini_directory() -> Option<PathBuf> {
    let mut paths = Vec::new();
    if let Some(path) = env::var_os("DUALDOCK_GEMINI_CLI_DIR").map(PathBuf::from) { paths.push(path); }
    let mut prefixes = path_dirs();
    if let Some(path) = env::var_os("APPDATA").map(PathBuf::from) { prefixes.push(path.join("npm")); }
    if let Some(path) = env::var_os("npm_config_prefix").map(PathBuf::from) { prefixes.push(path); }
    paths.extend(prefixes.into_iter().map(|path| path.join("node_modules").join("@google").join("gemini-cli")));
    paths.into_iter().find(|path| path.is_absolute() && path.join("package.json").is_file())
}

fn read_gemini(home: &Path) -> Option<Vec<UsageRow>> {
    let directory = gemini_directory()?;
    let node = path_dirs().into_iter().map(|p| p.join("node.exe")).find(|p| p.is_file())?;
    let mut command = Command::new(node);
    command.args(["--input-type=module", "-"]).arg(directory).current_dir(home)
        .env_remove("NODE_OPTIONS").env_remove("GOOGLE_APPLICATION_CREDENTIALS")
        .env_remove("GOOGLE_CLOUD_ACCESS_TOKEN").env_remove("GOOGLE_GENAI_USE_GCA")
        .env("NO_BROWSER", "true");
    let mut reader = Reader::start(&mut command)?;
    reader.child.stdin.take()?.write_all(include_str!("../../bridge/gemini-usage.mjs").as_bytes()).ok()?;
    let result = reader.next(|value| value["usage"].is_array())?;
    let rows: Vec<UsageRow> = serde_json::from_value(result["usage"].clone()).ok()?;
    Some(rows.into_iter().filter(|row| row.provider == "gemini" &&
        matches!(row.scope.as_str(), "plan" | "flash") && (0.0..=100.0).contains(&row.used_percent)).collect())
}

fn antigravity_cli(home: &Path) -> Option<PathBuf> {
    let mut candidates: Vec<_> = env::var_os("DUALDOCK_AGY_EXE").map(PathBuf::from).into_iter().collect();
    candidates.push(home.join(r".gemini\bin\agy.exe"));
    candidates.push(home.join(r".antigravity\bin\agy.exe"));
    if let Some(local) = env::var_os("LOCALAPPDATA").map(PathBuf::from) {
        candidates.push(local.join("agy").join("bin").join("agy.exe"));
    }
    candidates.extend(path_dirs().into_iter().map(|path| path.join("agy.exe")));
    candidates.into_iter().find(|path| path.is_absolute() && path.is_file()).or_else(|| {
        let mut roots = vec![home.join(".gemini"), home.join(".antigravity")];
        if let Some(local) = env::var_os("LOCALAPPDATA").map(PathBuf::from) {
            roots.extend([local.join(r"Programs\Antigravity"), local.join(r"Google\Antigravity")]);
        }
        if let Some(programs) = env::var_os("ProgramFiles") {
            roots.push(PathBuf::from(programs).join(r"Google\Antigravity"));
        }
        roots.into_iter().filter(|path| path.is_absolute())
            .find_map(|path| packaged_exe(&path, &["agy.exe"], 6, &mut 800))
    })
}

fn antigravity_quota(result: &Value, at: &str) -> Option<Vec<UsageRow>> {
    if result["status"] != "SUCCESS" || result["command"]["name"] != "usage" || result["num_turns"].as_u64() != Some(0) {
        return None;
    }
    let groups = result["command"]["data"]["groups"].as_array()?;
    let buckets = groups.iter().filter_map(|group| group["buckets"].as_array()).flatten();
    let mut rows = Vec::new();
    for bucket in buckets {
        let Some(id) = bucket["id"].as_str() else { continue };
        let (scope, title) = match id {
            "gemini-5h" => ("plan", "Gemini 5時間枠"),
            "gemini-weekly" => ("weekly", "Gemini 週間枠"),
            _ => continue,
        };
        let Some(remaining) = bucket["remaining_fraction"].as_f64().filter(|v| (0.0..=1.0).contains(v)) else { continue };
        rows.push(UsageRow {
            provider: "gemini".into(), scope: scope.into(), used_percent: (1.0 - remaining) * 100.0,
            resets_at: None, reset_iso: bucket["reset_time"].as_str().filter(|time| time.len() < 60).map(str::to_owned),
            observed_at: at.into(), source: format!("Antigravity · {title}"),
        });
    }
    if !rows.iter().any(|row| row.scope == "plan") {
        if let Some(weekly) = rows.iter().find(|row| row.scope == "weekly") {
            rows.push(UsageRow { scope: "plan".into(), ..weekly.clone() });
        }
    }
    (!rows.is_empty()).then_some(rows)
}

fn read_antigravity(home: &Path) -> Option<Vec<UsageRow>> {
    let exe = antigravity_cli(home)?;
    let version = Reader::start(Command::new(&exe).arg("--version").current_dir(home))?.line()?;
    let parts = version.trim().split('.').map(str::parse::<u32>).collect::<Result<Vec<_>,_>>().ok()?;
    // Earlier releases could interpret /usage as an agent prompt.
    if parts.as_slice() < [1, 1, 11].as_slice() { return None; }
    let mut reader = Reader::start(Command::new(exe).args(["-p", "/usage", "--output-format", "json"]).current_dir(home))?;
    drop(reader.child.stdin.take());
    reader.deadline = Instant::now() + Duration::from_secs(18);
    antigravity_quota(&reader.document()?, &observed_now())
}

#[derive(Default)]
struct Snapshot { checked: Option<Instant>, rows: Vec<UsageRow> }

fn cached(cache: &Mutex<Snapshot>, force: bool, fetch: impl FnOnce() -> Option<Vec<UsageRow>>) -> Vec<UsageRow> {
    let Ok(mut snapshot) = cache.lock() else { return Vec::new() };
    if !force && snapshot.checked.is_some_and(|at| at.elapsed() < Duration::from_secs(120)) {
        return snapshot.rows.clone();
    }
    if let Some(rows) = fetch() { snapshot.rows = rows; }
    snapshot.checked = Some(Instant::now());
    snapshot.rows.clone()
}

pub(super) fn codex(home: &Path, force: bool) -> Vec<UsageRow> {
    static CACHE: OnceLock<Mutex<Snapshot>> = OnceLock::new();
    cached(CACHE.get_or_init(Mutex::default), force, || read_codex(home))
}

pub(super) fn gemini(home: &Path, force: bool) -> Vec<UsageRow> {
    static CACHE: OnceLock<Mutex<Snapshot>> = OnceLock::new();
    cached(CACHE.get_or_init(Mutex::default), force, || read_antigravity(home))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn codex_prefers_the_explicit_bucket_and_preserves_zero() {
        let rows = codex_quota(&json!({
            "rateLimits": {"primary":{"usedPercent":99}},
            "rateLimitsByLimitId": {"codex":{"primary":{"usedPercent":0,"resetsAt":1800000000}}}
        }), "2026-11-18T00:00:00Z");
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].used_percent, 0.0);
        assert_eq!(rows[0].resets_at, Some(1800000000));
    }
}
