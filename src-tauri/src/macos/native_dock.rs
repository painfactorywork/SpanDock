use std::{
    fs,
    io::{self, Write},
    path::Path,
    process::{Command, Stdio},
};
use tauri::{AppHandle, Manager};

const DOMAIN: &str = "com.apple.dock";
const AUTOHIDE: &str = "autohide";
const REVEAL_DELAY: &str = "autohide-delay";
const HIDDEN_REVEAL_DELAY: &str = "1000";

fn read_preference(key: &str) -> Result<Option<String>, String> {
    let output = Command::new("/usr/bin/defaults")
        .args(["read", DOMAIN, key])
        .env("LC_ALL", "C")
        .output()
        .map_err(|error| error.to_string())?;
    if output.status.success() {
        return Ok(Some(String::from_utf8_lossy(&output.stdout).trim().to_owned()));
    }
    let error = String::from_utf8_lossy(&output.stderr);
    if error.contains("does not exist") {
        return Ok(None);
    }
    Err(format!("標準Dockの設定を読み込めませんでした。 {error}"))
}

fn write_preference(key: &str, value: Option<&str>) -> Result<(), String> {
    let mut command = Command::new("/usr/bin/defaults");
    match (key, value) {
        (_, None) => command.args(["delete", DOMAIN, key]),
        (AUTOHIDE, Some("0")) => command.args(["write", DOMAIN, key, "-bool", "false"]),
        (AUTOHIDE, Some("1")) => command.args(["write", DOMAIN, key, "-bool", "true"]),
        (REVEAL_DELAY, Some(seconds)) if seconds.parse::<f64>().is_ok_and(f64::is_finite) => {
            command.args(["write", DOMAIN, key, "-float", seconds])
        }
        _ => return Err(format!("標準Dockの設定値が無効です。 {key}")),
    };
    let output = command.output().map_err(|error| error.to_string())?;
    if !output.status.success() {
        return Err(format!("標準Dockの設定を変更できませんでした。 {}", String::from_utf8_lossy(&output.stderr)));
    }
    Ok(())
}

fn save_previous(path: &Path, value: Option<&str>) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let mut file = fs::OpenOptions::new().create_new(true).write(true).open(path)
        .map_err(|error| error.to_string())?;
    if let Err(error) = file.write_all(value.unwrap_or("missing").as_bytes()).and_then(|()| file.sync_all()) {
        let _ = fs::remove_file(path);
        return Err(error.to_string());
    }
    Ok(())
}

fn matches_preference(key: &str, actual: Option<&str>, expected: &str) -> bool {
    if key == REVEAL_DELAY {
        actual.and_then(|value| value.parse::<f64>().ok()) == expected.parse::<f64>().ok()
    } else {
        actual == Some(expected)
    }
}

fn apply_preference(
    path: &Path,
    key: &str,
    hidden_value: &str,
    enabled: bool,
    changed: &mut bool,
) -> Result<(), String> {
    let previous = match fs::read_to_string(path) {
        Ok(value) => Some(value),
        Err(error) if error.kind() == io::ErrorKind::NotFound => None,
        Err(error) => return Err(error.to_string()),
    };
    if !enabled && previous.is_none() {
        return Ok(());
    }

    let current = read_preference(key)?;
    let already_hidden = matches_preference(key, current.as_deref(), hidden_value);
    if enabled && !already_hidden {
        if previous.is_none() {
            save_previous(path, current.as_deref())?;
        }
        write_preference(key, Some(hidden_value))?;
        *changed = true;
    } else if !enabled {
        if let Some(previous) = previous {
            if already_hidden {
                let restored = match (key, previous.as_str()) {
                    // Builds through 0.30.0 used "off" in the existing snapshot.
                    (AUTOHIDE, "off") => Some("0"),
                    (_, "missing") => None,
                    (_, value) => Some(value),
                };
                write_preference(key, restored)?;
                *changed = true;
            }
            fs::remove_file(path).map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

pub(crate) fn set_hidden(app: &AppHandle, enabled: bool) -> Result<(), String> {
    let config = app.path().app_config_dir().map_err(|error| error.to_string())?;
    let autohide_path = config.join("macos-dock-autohide.previous");
    let delay_path = config.join("macos-dock-autohide-delay.previous");
    let mut changed = false;
    let autohide = apply_preference(&autohide_path, AUTOHIDE, "1", enabled, &mut changed);
    let delay = if autohide.is_ok() || !enabled {
        apply_preference(&delay_path, REVEAL_DELAY, HIDDEN_REVEAL_DELAY, enabled, &mut changed)
    } else {
        Ok(())
    };
    if enabled && delay.is_err() && changed {
        let _ = apply_preference(&autohide_path, AUTOHIDE, "1", false, &mut changed);
    }
    if changed {
        // Dock reloads both preferences when macOS relaunches it.
        let _ = Command::new("/usr/bin/killall")
            .arg("Dock")
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    autohide.and(delay)
}
