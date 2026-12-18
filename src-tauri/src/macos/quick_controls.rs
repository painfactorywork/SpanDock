use serde_json::{json, Value};
use std::{
    ffi::{c_char, CStr, CString},
    ptr,
};
use tauri::WebviewWindow;

extern "C" {
    fn sd_quick_control(
        action: *const c_char,
        name: *const c_char,
        secret: *const c_char,
        value: i32,
    ) -> *mut c_char;
    fn sd_controls_free(pointer: *mut c_char);
    fn sd_request_wifi_location();
    fn sd_wifi_password(name: *const c_char) -> *mut c_char;
}

static WIFI: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
static BLUETOOTH: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
static AUDIO: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn check(window: &WebviewWindow, audio: bool) -> Result<(), String> {
    if window.label().starts_with("dock-") || (audio && window.label() == "volume-popup") {
        Ok(())
    } else {
        Err("ドックから実行してください。".into())
    }
}

fn take_string(pointer: *mut c_char) -> Option<String> {
    if pointer.is_null() {
        return None;
    }
    // The native bridge returns an owned NUL-terminated UTF-8 string.
    unsafe {
        let value = CStr::from_ptr(pointer).to_string_lossy().into_owned();
        sd_controls_free(pointer);
        Some(value)
    }
}

async fn request(
    action: &'static str,
    name: Option<CString>,
    secret: Option<String>,
    value: i32,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let action_name = CString::new(action).map_err(|error| error.to_string())?;
        let secret = secret
            .map(CString::new)
            .transpose()
            .map_err(|_| "Wi-Fiパスワードを読み取れませんでした。")?;
        let _audio_lock = if action.starts_with("audio_") {
            Some(AUDIO.lock().map_err(|error| error.to_string())?)
        } else {
            None
        };
        decode_result(unsafe {
            sd_quick_control(
                action_name.as_ptr(),
                name.as_ref().map_or(ptr::null(), |s| s.as_ptr()),
                secret.as_ref().map_or(ptr::null(), |s| s.as_ptr()),
                value,
            )
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

fn decode_result(pointer: *mut c_char) -> Result<Value, String> {
    let json = take_string(pointer).ok_or("Macのシステム情報を取得できませんでした。")?;
    let mut payload: Value = serde_json::from_str(&json).map_err(|error| error.to_string())?;
    if let Some(error) = payload["error"].as_str() {
        return Err(error.into());
    }
    Ok(payload["value"].take())
}

#[tauri::command]
pub async fn mac_input_sources(window: WebviewWindow, selected: Option<String>) -> Result<Value, String> {
    check(&window, false)?;
    let selected = selected.map(CString::new).transpose().map_err(|error| error.to_string())?;
    let (reply, result) = tokio::sync::oneshot::channel();
    window.run_on_main_thread(move || {
        let pointer = unsafe {
            sd_quick_control(c"input_sources".as_ptr(),
                selected.as_ref().map_or(ptr::null(), |source| source.as_ptr()),
                ptr::null(), 0)
        };
        let _ = reply.send(decode_result(pointer));
    }).map_err(|error| error.to_string())?;
    result.await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn set_radio_enabled(window: WebviewWindow, kind: String, enabled: bool) -> Result<(), String> {
    check(&window, false)?;
    if kind != "wifi" {
        return Err("Bluetoothの電源はMacのシステム設定から切り替えてください。".into());
    }
    let _operation = WIFI.try_lock().map_err(|_| "Wi-Fiを確認しています。")?;
    request("wifi_set_power", None, None, i32::from(enabled)).await?;
    Ok(())
}

#[tauri::command]
pub async fn list_dock_apps(window: WebviewWindow) -> Result<Value, String> {
    check(&window, false)?;
    request("dock_apps", None, None, 0).await
}

#[tauri::command]
pub async fn get_radio_snapshot(window: WebviewWindow) -> Result<Value, String> {
    check(&window, false)?;
    Ok(json!({"wifi": request("wifi_power", None, None, 0).await.ok(), "bluetooth": null}))
}

#[tauri::command]
pub async fn list_wifi_networks(window: WebviewWindow) -> Result<Value, String> {
    check(&window, false)?;
    let _operation = WIFI.try_lock().map_err(|_| "Wi-Fiを確認しています。")?;
    let (reply, done) = tokio::sync::oneshot::channel();
    window
        .run_on_main_thread(move || {
            let _ = reply.send(unsafe { sd_request_wifi_location() });
        })
        .map_err(|error| error.to_string())?;
    done.await.map_err(|error| error.to_string())?;
    request("wifi_scan", None, None, 0).await
}

#[tauri::command]
pub async fn connect_wifi_network(
    window: WebviewWindow,
    id: String,
    password_required: Option<bool>,
) -> Result<(), String> {
    check(&window, false)?;
    if id.is_empty() || id.len() > 32 {
        return Err("Wi-Fi名が無効です。".into());
    }
    let name = CString::new(id).map_err(|_| "Wi-Fi名が無効です。")?;
    let _operation = WIFI.try_lock().map_err(|_| "別のWi-Fi操作が進行中です。")?;
    let secret = if password_required.unwrap_or(false) {
        let (reply, done) = tokio::sync::oneshot::channel();
        let prompt_name = name.clone();
        window
            .run_on_main_thread(move || {
                let _ = reply.send(take_string(unsafe {
                    sd_wifi_password(prompt_name.as_ptr())
                }));
            })
            .map_err(|error| error.to_string())?;
        let Some(secret) = done.await.map_err(|error| error.to_string())? else {
            return Ok(());
        };
        Some(secret)
    } else {
        None
    };
    request("wifi_connect", Some(name), secret, 0)
        .await
        .map(|_| ())
}

#[tauri::command]
pub async fn get_bluetooth_devices(window: WebviewWindow) -> Result<Value, String> {
    check(&window, false)?;
    let _operation = BLUETOOTH
        .try_lock()
        .map_err(|_| "Bluetooth機器を確認しています。")?;
    request("bluetooth", None, None, 0).await
}

#[tauri::command]
pub async fn get_audio_snapshot(window: WebviewWindow) -> Result<Value, String> {
    check(&window, true)?;
    request("audio_snapshot", None, None, 0).await
}

#[tauri::command]
pub async fn get_audio_mixer(window: WebviewWindow) -> Result<Value, String> {
    let mut snapshot = get_audio_snapshot(window).await?;
    snapshot["streams"] = json!([]);
    Ok(snapshot)
}

#[tauri::command]
pub async fn adjust_audio_volume(
    window: WebviewWindow,
    microphone: bool,
    steps: i32,
) -> Result<Value, String> {
    check(&window, true)?;
    if microphone {
        return Err("Macのサウンド設定で入力音量を変更してください。".into());
    }
    request("audio_adjust", None, None, steps.clamp(-20, 20)).await
}

#[tauri::command]
pub async fn audio_control(
    window: WebviewWindow,
    microphone: bool,
    action: String,
) -> Result<(), String> {
    match action.as_str() {
        "up" => adjust_audio_volume(window, microphone, 1).await.map(|_| ()),
        "down" => adjust_audio_volume(window, microphone, -1)
            .await
            .map(|_| ()),
        "mute" => {
            check(&window, true)?;
            if microphone {
                return Err("Macのサウンド設定で入力音量を変更してください。".into());
            }
            request("audio_mute", None, None, 0).await.map(|_| ())
        }
        _ => Err("無効な音量操作です。".into()),
    }
}

#[tauri::command]
pub async fn set_output_volume(window: WebviewWindow, level: u8) -> Result<(), String> {
    check(&window, true)?;
    if level > 100 {
        return Err("音量は0〜100で指定してください。".into());
    }
    request("audio_set", None, None, i32::from(level))
        .await
        .map(|_| ())
}
