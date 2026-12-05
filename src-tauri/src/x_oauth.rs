use serde::{Deserialize, Serialize};
use tauri::Emitter;
use std::{
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
    sync::{mpsc, Mutex, OnceLock},
    time::{Duration, Instant},
};

const CALLBACK: &str = "http://127.0.0.1:17697/x/callback";
const TOKEN_URL: &str = "https://api.x.com/2/oauth2/token";
const PROFILE_URL: &str = "https://api.x.com/2/users/me?user.fields=public_metrics";

#[tauri::command]
pub async fn copy_x_callback(window: tauri::WebviewWindow) -> Result<(), String> {
    if window.label() != "sns-x" { return Err("Xの認証画面からコピーしてください。".into()); }
    #[cfg(target_os = "linux")]
    return Err("表示されたコールバックURLを選択してコピーしてください。".into());
    #[cfg(windows)]
    tauri::async_runtime::spawn_blocking(|| {
        use std::{os::windows::process::CommandExt, path::PathBuf, process::{Command, Stdio}};
        let root = std::env::var_os("SystemRoot").ok_or("Windowsフォルダーを取得できませんでした。")?;
        let mut clipboard = Command::new(PathBuf::from(root).join(r"System32\clip.exe"))
            .creation_flags(0x0800_0000)
            .stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null())
            .spawn().map_err(|_| "クリップボードを開けませんでした。")?;
        let written = clipboard.stdin.take().ok_or("クリップボードに接続できませんでした。")
            .and_then(|mut stdin| stdin.write_all(CALLBACK.as_bytes()).map_err(|_| "クリップボードに書き込めませんでした。"));
        let status = clipboard.wait().map_err(|_| "コピー結果を確認できませんでした。")?;
        written?;
        if status.success() { Ok(()) } else { Err("クリップボードに書き込めませんでした。") }
    }).await.map_err(|error| error.to_string())?.map_err(str::to_owned)
}

struct PendingAuth {
    state: String,
    manual_code: mpsc::SyncSender<String>,
}
static SESSION: Mutex<Option<PendingAuth>> = Mutex::new(None);

#[derive(Deserialize, Serialize)]
pub struct Tokens {
    access_token: String,
    refresh_token: Option<String>,
    expires_in: u64,
}

#[derive(Serialize)]
pub struct LinkedAccount {
    username: Option<String>,
    followers: Option<u64>,
    tokens: Tokens,
    profile_error: Option<String>,
}

fn allowed(value: &str, min: usize, max: usize) -> bool {
    (min..=max).contains(&value.len())
        && value.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
}

fn allowed_client_id(value: &str) -> bool {
    (8..=256).contains(&value.len())
        && value.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_.:+/=".contains(&b))
}

fn http() -> &'static reqwest::Client {
    static HTTP: OnceLock<reqwest::Client> = OnceLock::new();
    HTTP.get_or_init(|| reqwest::Client::builder()
        .user_agent(concat!("DualDock/", env!("CARGO_PKG_VERSION")))
        .timeout(Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::none())
        .build().expect("X API client"))
}

async fn exchange(fields: &[(&str, &str)]) -> Result<Tokens, String> {
    let response = http().post(TOKEN_URL).form(fields).send().await
        .map_err(|_| "Xの認証サーバーに接続できませんでした".to_string())?;
    let status = response.status();
    let body = response.text().await.map_err(|_| "Xの認証応答を取得できませんでした")?;
    if !status.is_success() {
        if body.contains("unauthorized_client") || body.contains("Missing valid authorization header") {
            return Err("Xのトークン交換に失敗しました。Developer PortalのUser authentication settingsでType of Appを「Native App（Public client）」に設定してください".into());
        }
        if body.contains("invalid_client") {
            return Err("OAuth 2.0 Client IDが無効です（API KeyではなくOAuth 2.0 Client IDを入力してください）".into());
        }
        if body.contains("invalid_grant") {
            if fields.contains(&("grant_type", "refresh_token")) { return Err("X_REFRESH_REVOKED".into()); }
            return Err("Xの認可コードまたは更新トークンの有効期限が切れました。SpanDockからもう一度ブラウザーで認可してください".into());
        }
        return Err(format!("Xの認証に失敗しました（HTTP {}）。Developer Consoleの設定とコールバックURLを確認してください", status.as_u16()));
    }
    serde_json::from_str(&body).map_err(|_| "Xの認証応答を読み取れませんでした".into())
}

fn active(state: &str) -> bool {
    SESSION.lock().ok().is_some_and(|session| session.as_ref().is_some_and(|pending| pending.state == state))
}

struct Session(String);
impl Drop for Session {
    fn drop(&mut self) {
        if let Ok(mut session) = SESSION.lock() {
            if session.as_ref().is_some_and(|pending| pending.state == self.0) { *session = None; }
        }
    }
}

fn callback_result(address: &str, state: &str) -> Option<Result<String, &'static str>> {
    if address.len() > 8192 { return None; }
    let url = reqwest::Url::parse(address).ok()?;
    if url.scheme() != "http" || url.host_str() != Some("127.0.0.1") || url.port() != Some(17697)
        || url.path() != "/x/callback" || !url.username().is_empty() || url.password().is_some() || url.fragment().is_some() {
        return None;
    }
    let mut states = url.query_pairs().filter(|(key, _)| key == "state");
    if !states.next().is_some_and(|(_, value)| value == state) || states.next().is_some() { return None; }
    if let Some((_, error)) = url.query_pairs().find(|(key, _)| key == "error") {
        return Some(Err(if error == "access_denied" { "Xの認可がキャンセルされました" }
            else { "Xが認可を拒否しました。Developer ConsoleのCallback URIとアプリ設定を確認してください" }));
    }
    let mut codes = url.query_pairs().filter(|(key, _)| key == "code");
    let code = codes.next().filter(|(_, code)| !code.is_empty() && code.len() <= 4096);
    match (code, codes.next()) {
        (Some((_, code)), None) => Some(Ok(code.into_owned())),
        _ => Some(Err("認可コードを受け取れませんでした。SpanDockから認証をやり直してください")),
    }
}

fn callback(listener: TcpListener, state: &str, manual: mpsc::Receiver<String>) -> Result<String, String> {
    let deadline = Instant::now() + Duration::from_secs(180);
    while Instant::now() < deadline && active(state) {
        if let Ok(code) = manual.try_recv() { return Ok(code); }
        let mut stream = match listener.accept() {
            Ok((stream, _)) => stream,
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(75));
                continue;
            }
            Err(_) => return Err("ブラウザーからの応答を受け取れませんでした".into()),
        };
        let _ = stream.set_nonblocking(false);
        let _ = stream.set_read_timeout(Some(Duration::from_millis(750)));
        let _ = stream.set_write_timeout(Some(Duration::from_millis(750)));
        let mut reader = BufReader::new(&stream);
        let mut line = String::new();
        if reader.by_ref().take(8192).read_line(&mut line).is_err() || line.trim().is_empty() {
            continue;
        }
        let mut parts = line.split_whitespace();
        let method = parts.next();
        let raw_path = parts.next().unwrap_or("");
        if method != Some("GET") || !raw_path.starts_with("/x/callback") {
            let body = "Not Found";
            let _ = write!(stream, "HTTP/1.1 404 Not Found\r\nContent-Type: text/plain; charset=utf-8\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}", body.len());
            let _ = stream.flush();
            continue;
        }
        let result = callback_result(&format!("http://127.0.0.1:17697{raw_path}"), state);
        let (status, body) = match &result {
            Some(Ok(_)) => ("200 OK", "認可を受け取りました。SpanDockに戻って接続結果を確認してください。"),
            Some(Err(message)) => ("400 Bad Request", *message),
            None => ("400 Bad Request", "この認可リクエストは無効です。SpanDockから開いた最新のタブでお試しください。"),
        };
        let _ = write!(stream, "HTTP/1.1 {status}\r\nContent-Type: text/plain; charset=utf-8\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}", body.len());
        let _ = stream.flush();
        if let Some(result) = result { return result.map_err(str::to_owned); }
    }
    Err(if active(state) { format!("ブラウザーから認可結果が届きませんでした。X Developer ConsoleのCallback URIに {CALLBACK} を登録し、SpanDockから認証をやり直してください。") } else { "Xの認証をキャンセルしました".into() })
}

#[tauri::command]
pub async fn connect_x_oauth(window: tauri::WebviewWindow, client_id: String, state: String, verifier: String, challenge: String) -> Result<LinkedAccount, String> {
    if !matches!(window.label(), "sns-x" | "sns-all") || !allowed_client_id(&client_id) || !allowed(&state, 40, 80)
        || !allowed(&verifier, 43, 128) || !allowed(&challenge, 43, 43) {
        return Err("XのOAuth 2.0 Client IDを確認してください".into());
    }
    let listener = TcpListener::bind("127.0.0.1:17697").map_err(|_| "認証の受け取り口を開けません。ほかの認証を終了してください")?;
    listener.set_nonblocking(true).map_err(|_| "認証の受け取り口を準備できませんでした")?;
    let (send, receive) = mpsc::sync_channel(1);
    {
        let mut session = SESSION.lock().map_err(|_| "認証を開始できませんでした")?;
        if session.is_some() { return Err("別の認証が進行中です".into()); }
        *session = Some(PendingAuth { state: state.clone(), manual_code: send });
    }
    let _session = Session(state.clone());
    let mut url = reqwest::Url::parse("https://x.com/i/oauth2/authorize").expect("authorization URL");
    url.query_pairs_mut().extend_pairs([
        ("response_type", "code"), ("client_id", &client_id), ("redirect_uri", CALLBACK),
        ("scope", "tweet.read users.read offline.access"), ("state", &state),
        ("code_challenge", &challenge), ("code_challenge_method", "S256"),
    ]);
    crate::launch_target(url.to_string()).map_err(|_| "ブラウザーを開けませんでした")?;
    let waiting = state.clone();
    let code = tauri::async_runtime::spawn_blocking(move || callback(listener, &waiting, receive)).await
        .map_err(|_| "ブラウザーからの応答を受け取れませんでした")??;
    if !active(&state) { return Err("Xの認証をキャンセルしました".into()); }
    let _ = window.emit_to(window.label(), "x-oauth-callback-received", &state);
    let tokens = exchange(&[("grant_type", "authorization_code"), ("code", &code), ("redirect_uri", CALLBACK),
        ("client_id", &client_id), ("code_verifier", &verifier)]).await?;
    let profile = x_profile(&tokens.access_token).await;
    if !active(&state) { return Err("Xの認証をキャンセルしました".into()); }
    Ok(match profile {
        Ok((username, followers)) => LinkedAccount { username: Some(username), followers, tokens, profile_error: None },
        Err(error) => LinkedAccount { username: None, followers: None, tokens, profile_error: Some(error) },
    })
}

async fn x_profile(access_token: &str) -> Result<(String, Option<u64>), String> {
    let response = http().get(PROFILE_URL).bearer_auth(access_token).send().await
        .map_err(|_| "Xプロフィールに接続できませんでした")?;
    if !response.status().is_success() {
        return Err(format!("Xプロフィールを取得できませんでした（HTTP {}）", response.status().as_u16()));
    }
    let body = response.text().await.map_err(|_| "Xプロフィールを取得できませんでした")?;
    let profile: serde_json::Value = serde_json::from_str(&body).map_err(|_| "Xプロフィールを読み取れませんでした")?;
    let username = profile["data"]["username"].as_str().filter(|name| allowed(name,1,15))
        .ok_or("Xのユーザー名を取得できませんでした")?.to_owned();
    Ok((username, profile["data"]["public_metrics"]["followers_count"].as_u64()))
}

#[tauri::command]
pub fn submit_x_oauth_redirect(window: tauri::WebviewWindow, state: String, address: String) -> Result<(), String> {
    if !matches!(window.label(), "sns-x" | "sns-all") { return Err("Xの認証画面から入力してください".into()); }
    let session = SESSION.lock().map_err(|_| "認証の状態を確認できませんでした")?;
    let pending = session.as_ref().filter(|pending| pending.state == state).ok_or("認証をやり直してください")?;
    let code = callback_result(address.trim(), &pending.state)
        .ok_or("今回の認可タブに表示された、127.0.0.1の戻り先URLを貼り付けてください")??;
    pending.manual_code.try_send(code).map_err(|_| "認可結果をすでに受け取ったか、待ち時間を過ぎています".into())
}

#[tauri::command]
pub fn cancel_x_oauth(window: tauri::WebviewWindow, state: String) {
    if !matches!(window.label(), "sns-x" | "sns-all") { return; }
    if let Ok(mut session) = SESSION.lock() {
        if session.as_ref().is_some_and(|pending| pending.state == state) { *session = None; }
    }
}

#[tauri::command]
pub async fn refresh_x_oauth(client_id: String, refresh_token: String) -> Result<Tokens, String> {
    if !allowed_client_id(&client_id) || refresh_token.is_empty() || refresh_token.len() > 4096 {
        return Err("Xの認証をやり直してください".into());
    }
    exchange(&[("grant_type", "refresh_token"), ("client_id", &client_id), ("refresh_token", &refresh_token)]).await
}
