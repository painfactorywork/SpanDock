use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{fs, io::{Read, Seek, SeekFrom}, path::{Path, PathBuf}, time::SystemTime};

#[path = "ai_live.rs"]
mod live;
pub(crate) use live::observed_now;

#[derive(Clone, Deserialize, Serialize)]
pub struct UsageRow {
    provider: String, scope: String, used_percent: f64,
    resets_at: Option<i64>, reset_iso: Option<String>, observed_at: String, source: String,
}
pub(crate) fn number(value: &Value) -> Option<f64> { value.as_f64().filter(|n| n.is_finite() && *n >= 0.0 && *n <= 100.0) }
fn parse_codex(text: &str) -> Vec<UsageRow> {
    for line in text.lines().rev() {
        let Ok(event) = serde_json::from_str::<Value>(line) else { continue };
        if event["type"] != "event_msg" || event["payload"]["type"] != "token_count" { continue; }
        let limits = &event["payload"]["rate_limits"];
        if limits["limit_id"].as_str().is_some_and(|id| id != "codex") { continue; }
        let mut rows = Vec::new();
        for scope in ["primary", "secondary"] {
            let item = &limits[scope];
            if let Some(used) = number(&item["used_percent"]) {
                rows.push(UsageRow { provider: "codex".into(), scope: scope.into(), used_percent: used,
                    resets_at: item["resets_at"].as_i64(), reset_iso: None, observed_at: event["timestamp"].as_str().unwrap_or("").into(),
                    source: "Codex ローカルログ（最終観測値）".into() });
            }
        }
        if !rows.is_empty() { return rows; }
    }
    Vec::new()
}
fn scan(path: &Path, depth: usize, files: &mut Vec<(SystemTime, PathBuf)>, budget: &mut usize) {
    if depth == 0 || *budget == 0 { return; }
    let Ok(entries) = fs::read_dir(path) else { return };
    for entry in entries.flatten() {
        if *budget == 0 { break; } *budget -= 1;
        let Ok(kind) = entry.file_type() else { continue };
        if kind.is_dir() { scan(&entry.path(), depth - 1, files, budget); }
        else if kind.is_file() && entry.path().extension().is_some_and(|e| e == "jsonl") {
            if let Ok(time) = entry.metadata().and_then(|m| m.modified()) { files.push((time, entry.path())); }
        }
    }
}
fn read_usage(chatgpt: bool, gemini: bool, force: bool) -> Vec<UsageRow> {
    let mut rows = Vec::new();
    let Some(home) = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from) else { return rows };
    let codex = std::env::var_os("CODEX_HOME").map(PathBuf::from).unwrap_or_else(|| home.join(".codex"));
    let mut files = Vec::new(); let mut budget = 20000;
    scan(&codex.join("sessions"), 5, &mut files, &mut budget);
    files.sort_by(|a,b| b.0.cmp(&a.0));
    let mut newest = Vec::new();
    for (_,path) in files.into_iter().take(12) {
        let Ok(mut file) = fs::File::open(path) else { continue };
        let Ok(size) = file.metadata().map(|m| m.len()) else { continue };
        let _ = file.seek(SeekFrom::Start(size.saturating_sub(1024 * 1024)));
        let mut bytes = Vec::new();
        if file.take(1024 * 1024).read_to_end(&mut bytes).is_ok() {
            let parsed = parse_codex(&String::from_utf8_lossy(&bytes));
            if parsed.first().map(|r| &r.observed_at) > newest.first().map(|r: &UsageRow| &r.observed_at) { newest = parsed; }
        }
    }
    if chatgpt {
        let snapshot = live::codex(&home, force);
        if !snapshot.is_empty() { newest = snapshot; }
        for row in &newest {
            let scope = if row.scope == "primary" { "plan" } else { "secondary" };
            rows.push(UsageRow { provider: "chatgpt".into(), scope: scope.into(), ..row.clone() });
        }
    }
    rows.extend(newest);
    if gemini {
        rows.extend(live::gemini(&home, force));
        if let Ok(file)=fs::File::open(home.join(".dualdock").join("gemini-web-usage.json")) {
            let mut text=String::new();
            if file.take(4096).read_to_string(&mut text).is_ok(){
                if let Ok(value)=serde_json::from_str::<Value>(&text){
                    if let Some(items)=value["rows"].as_array(){
                        for item in items.iter().take(2){
                            let Some(scope)=item["scope"].as_str().filter(|scope|matches!(*scope,"plan"|"weekly")) else {continue};
                            if let Some(used)=number(&item["used_percent"]){rows.push(UsageRow{provider:"gemini-web".into(),scope:scope.into(),used_percent:used,resets_at:None,reset_iso:item["reset_iso"].as_str().filter(|value|value.len()<60).map(str::to_owned),observed_at:value["observed_at"].as_str().unwrap_or("").into(),source:"Gemini Web 使用量パネル（最終観測値）".into()});}
                        }
                    }
                }
            }
        }
    }
    // Muse browser bridge contains validated usage numbers only.
    if let Ok(text)=fs::read_to_string(home.join(".dualdock").join("muse-usage.json")){
        if text.len()<=4096 {
            if let Ok(value)=serde_json::from_str::<Value>(&text){
                if let Some(items)=value["rows"].as_array(){for item in items.iter().take(2){
                    if item["scope"]=="weekly" {if let Some(used)=number(&item["used_percent"]){
                        rows.push(UsageRow{provider:"muse".into(),scope:"weekly".into(),used_percent:used,resets_at:None,reset_iso:None,observed_at:value["observed_at"].as_str().unwrap_or("").into(),source:"Muse 利用状況（ブラウザー連携・最終観測値）".into()});
                    }}
                }}
            }
        }
    }
    if let Ok(text)=fs::read_to_string(home.join(".dualdock").join("claude-web-usage.json")){
        if text.len()<=4096 {if let Ok(value)=serde_json::from_str::<Value>(&text){
            if let Some(items)=value["rows"].as_array(){for item in items.iter().take(2){
                let Some(scope)=item["scope"].as_str().filter(|scope|matches!(*scope,"five_hour"|"seven_day")) else{continue};
                if let Some(used)=number(&item["used_percent"]){rows.push(UsageRow{provider:"claude".into(),scope:scope.into(),used_percent:used,resets_at:None,reset_iso:None,observed_at:value["observed_at"].as_str().unwrap_or("").into(),source:"Claude Web 使用量（ブラウザー連携・最終観測値）".into()});}
            }}
        }}
    }
    // Optional bridge output from Claude Code's documented statusLine JSON.
    // Only the rate-limit fields are read; auth files and message text are never returned.
    let bridge = home.join(".dualdock").join("claude-usage.json");
    if let Ok(file) = fs::File::open(bridge) {
        let mut bytes = Vec::new();
        if file.take(65536).read_to_end(&mut bytes).is_ok() {
            if let Ok(data) = serde_json::from_slice::<Value>(&bytes) {
                for scope in ["five_hour", "seven_day"] {
                    let item = &data["rate_limits"][scope];
                    if let Some(used) = number(&item["used_percentage"]) {
                        rows.push(UsageRow { provider: "claude".into(), scope: scope.into(), used_percent: used,
                            resets_at: item["resets_at"].as_i64(), reset_iso: None, observed_at: data["observed_at"].as_str().unwrap_or("").into(),
                            source: "Claude Code statusLine（最終観測値）".into() });
                    }
                }
            }
        }
    }
    rows
}
#[tauri::command]
pub async fn get_ai_usage(chatgpt: Option<bool>, gemini: Option<bool>, force: Option<bool>) -> Result<Vec<UsageRow>, String> {
    tauri::async_runtime::spawn_blocking(move || read_usage(chatgpt.unwrap_or(false), gemini.unwrap_or(false), force.unwrap_or(false))).await.map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reads_only_explicit_quota_not_context_tokens() {
        let rows = parse_codex(r#"{"type":"event_msg","timestamp":"2026-11-17T01:00:00Z","payload":{"type":"token_count","rate_limits":{"primary":{"used_percent":25,"resets_at":1800000000}}}}"#);
        assert_eq!(rows.len(), 1); assert_eq!(rows[0].used_percent, 25.0);
        assert!(parse_codex(r#"{"payload":{"info":{"total_tokens":300}}}"#).is_empty());
    }
}
