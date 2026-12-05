use serde::Serialize;
use serde_json::Value;
use std::{process::Command, sync::Mutex};

static AUDIO_CHANGE: Mutex<()> = Mutex::new(());

#[derive(Serialize)]
pub struct AudioSnapshot {
    volume: Option<u8>,
    muted: Option<bool>,
    microphone_volume: Option<u8>,
    microphone_muted: Option<bool>,
}

#[derive(Serialize)]
struct AudioStream {
    id: String,
    name: String,
    volume: u8,
    muted: bool,
}

#[derive(Serialize)]
pub struct AudioMixer {
    volume: Option<u8>,
    muted: bool,
    streams: Vec<AudioStream>,
}

async fn run<T: Send + 'static>(
    job: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(|error| error.to_string())?
}

fn pactl(args: &[&str]) -> Result<String, String> {
    let result = Command::new("pactl")
        .env("LC_ALL", "C")
        .args(args)
        .output()
        .map_err(|error| format!("音声サービスに接続できません: {error}"))?;
    if !result.status.success() {
        return Err(String::from_utf8_lossy(&result.stderr).trim().to_owned());
    }
    Ok(String::from_utf8_lossy(&result.stdout).into_owned())
}

fn endpoint(microphone: bool) -> (&'static str, &'static str) {
    if microphone {
        ("source", "@DEFAULT_SOURCE@")
    } else {
        ("sink", "@DEFAULT_SINK@")
    }
}

fn percentage(value: &str) -> Option<u8> {
    value
        .strip_suffix('%')?
        .trim()
        .parse::<u32>()
        .ok()
        .map(|n| n.min(100) as u8)
}

fn read_volume(microphone: bool) -> Result<u8, String> {
    let (kind, name) = endpoint(microphone);
    pactl(&[&format!("get-{kind}-volume"), name])?
        .split_whitespace()
        .filter_map(percentage)
        .max()
        .ok_or_else(|| "現在の音量を取得できません".into())
}

fn read_mute(microphone: bool) -> Option<bool> {
    let (kind, name) = endpoint(microphone);
    match pactl(&[&format!("get-{kind}-mute"), name]).ok()?.trim() {
        "Mute: yes" => Some(true),
        "Mute: no" => Some(false),
        _ => None,
    }
}

fn write_volume(microphone: bool, level: u8) -> Result<(), String> {
    let (kind, name) = endpoint(microphone);
    pactl(&[&format!("set-{kind}-volume"), name, &format!("{level}%")]).map(|_| ())
}

fn change_volume(microphone: bool, steps: i8) -> Result<u8, String> {
    let level = (i16::from(read_volume(microphone)?) + i16::from(steps)).clamp(0, 100) as u8;
    write_volume(microphone, level)?;
    Ok(level)
}

#[tauri::command]
pub async fn get_audio_snapshot() -> Result<AudioSnapshot, String> {
    run(|| {
        Ok(AudioSnapshot {
            volume: read_volume(false).ok(),
            muted: read_mute(false),
            microphone_volume: read_volume(true).ok(),
            microphone_muted: read_mute(true),
        })
    })
    .await
}

#[tauri::command]
pub async fn audio_control(microphone: bool, action: String) -> Result<(), String> {
    run(move || {
        let _lock = AUDIO_CHANGE.lock().map_err(|error| error.to_string())?;
        match action.as_str() {
            "up" => change_volume(microphone, 1).map(|_| ()),
            "down" => change_volume(microphone, -1).map(|_| ()),
            "mute" => {
                let (kind, name) = endpoint(microphone);
                pactl(&[&format!("set-{kind}-mute"), name, "toggle"]).map(|_| ())
            }
            _ => Err("無効な音量操作です".into()),
        }
    })
    .await
}

#[tauri::command]
pub async fn adjust_audio_volume(microphone: bool, steps: i8) -> Result<u8, String> {
    if steps == 0 || !(-20..=20).contains(&steps) {
        return Err("音量の変更幅が無効です".into());
    }
    run(move || {
        let _lock = AUDIO_CHANGE.lock().map_err(|error| error.to_string())?;
        change_volume(microphone, steps)
    })
    .await
}

#[tauri::command]
pub async fn set_output_volume(level: u8) -> Result<(), String> {
    if level > 100 {
        return Err("音量は0〜100で指定してください".into());
    }
    run(move || {
        let _lock = AUDIO_CHANGE.lock().map_err(|error| error.to_string())?;
        write_volume(false, level)
    })
    .await
}

fn stream(value: &Value) -> Option<AudioStream> {
    let index = value["index"].as_u64()?;
    let volume = value["volume"]
        .as_object()?
        .values()
        .filter_map(|channel| percentage(channel["value_percent"].as_str()?))
        .max()?;
    let name = [
        "application.name",
        "media.name",
        "application.process.binary",
    ]
    .into_iter()
    .filter_map(|key| value["properties"][key].as_str())
    .find(|name| !name.trim().is_empty())
    .map(str::to_owned)
    .unwrap_or_else(|| format!("アプリ ({index})"));
    Some(AudioStream {
        id: index.to_string(),
        name,
        volume,
        muted: value["mute"].as_bool()?,
    })
}

#[tauri::command]
pub async fn get_audio_mixer() -> Result<AudioMixer, String> {
    run(|| {
        let output = pactl(&["--format=json", "list", "sink-inputs"])?;
        let values: Vec<Value> =
            serde_json::from_str(&output).map_err(|error| error.to_string())?;
        let mut streams: Vec<_> = values.iter().filter_map(stream).collect();
        streams.sort_by_cached_key(|row| (row.name.to_lowercase(), row.id.clone()));
        Ok(AudioMixer {
            volume: read_volume(false).ok(),
            muted: read_mute(false).unwrap_or(false),
            streams,
        })
    })
    .await
}

#[tauri::command]
pub async fn set_stream_volume(
    id: String,
    level: Option<u8>,
    muted: Option<bool>,
) -> Result<(), String> {
    let id = id
        .parse::<u32>()
        .map_err(|_| "音声ストリームが無効です")?
        .to_string();
    if level.is_some_and(|n| n > 100) || (level.is_none() && muted.is_none()) {
        return Err("音量は0〜100で指定してください".into());
    }
    run(move || {
        let _lock = AUDIO_CHANGE.lock().map_err(|error| error.to_string())?;
        if let Some(level) = level {
            pactl(&["set-sink-input-volume", &id, &format!("{level}%")])?;
        }
        if let Some(muted) = muted {
            pactl(&["set-sink-input-mute", &id, if muted { "1" } else { "0" }])?;
        }
        Ok(())
    })
    .await
}
