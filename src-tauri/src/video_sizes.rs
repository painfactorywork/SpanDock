use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{Mutex, OnceLock},
    time::Duration,
};
use tauri::{AppHandle, Manager, Window};

#[derive(Clone, Copy, Deserialize, PartialEq, Serialize)]
struct Size {
    width: u32,
    height: u32,
}

#[derive(Default)]
struct State {
    sizes: HashMap<String, Size>,
    revision: u64,
    loaded: bool,
}

static STATE: OnceLock<Mutex<State>> = OnceLock::new();

fn path(app: &AppHandle) -> Option<PathBuf> {
    Some(
        app.path()
            .app_config_dir()
            .ok()?
            .join("video-window-sizes.json"),
    )
}

fn load(state: &mut State, app: &AppHandle) {
    if state.loaded {
        return;
    }
    if let Some(sizes) = path(app)
        .and_then(|path| std::fs::read(path).ok())
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
    {
        state.sizes = sizes;
    }
    state.loaded = true;
}

pub(crate) fn preferred(app: &AppHandle, service: &str, fallback: (f64, f64)) -> (f64, f64) {
    let Ok(mut state) = STATE.get_or_init(Mutex::default).lock() else {
        return fallback;
    };
    load(&mut state, app);
    state
        .sizes
        .get(service)
        .filter(|size| (260..=7680).contains(&size.width) && (220..=4320).contains(&size.height))
        .map(|size| (f64::from(size.width), f64::from(size.height)))
        .unwrap_or(fallback)
}

pub(crate) fn remember(window: &Window, immediately: bool) {
    let Some(service) = window.label().strip_prefix("video-mini-") else {
        return;
    };
    if !matches!(
        service,
        "netflix" | "prime-video" | "disney-plus" | "hulu" | "u-next" | "apple-tv"
    ) {
        return;
    }
    if !matches!(window.is_maximized(), Ok(false))
        || !matches!(window.is_minimized(), Ok(false))
        || !matches!(window.is_fullscreen(), Ok(false))
    {
        return;
    }
    let Ok(size) = window.outer_size() else {
        return;
    };
    let Ok(scale) = window.scale_factor() else {
        return;
    };
    if !scale.is_finite() || scale <= 0.0 {
        return;
    }
    let size = Size {
        width: (f64::from(size.width) / scale).round() as u32,
        height: (f64::from(size.height) / scale).round() as u32,
    };
    if size.width < 260 || size.height < 220 {
        return;
    }
    let app = window.app_handle().clone();
    let state = STATE.get_or_init(Mutex::default);
    let revision = {
        let Ok(mut current) = state.lock() else {
            return;
        };
        load(&mut current, &app);
        if current.sizes.get(service) == Some(&size) && !immediately {
            return;
        }
        current.sizes.insert(service.to_owned(), size);
        current.revision += 1;
        current.revision
    };
    let save = move || {
        let Ok(current) = state.lock() else {
            return;
        };
        if current.revision != revision {
            return;
        }
        if let (Some(path), Ok(bytes)) = (path(&app), serde_json::to_vec(&current.sizes)) {
            if let Err(error) = crate::usage_integration::write_atomic(&path, &bytes) {
                crate::window_trace(&app, &format!("failed to save video window sizes: {error}"));
            }
        }
    };
    if immediately {
        save();
    } else {
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_millis(500)).await;
            save();
        });
    }
}
