use serde::Deserialize;
use std::{
    collections::HashMap,
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};
use tauri::WebviewWindow;

type VideoTitles = HashMap<&'static str, (Instant, String)>;
static TITLES: OnceLock<Mutex<VideoTitles>> = OnceLock::new();
const PREFIX: &str = "SpanDockVideo:";

pub(crate) fn provider(url: &reqwest::Url) -> Option<&'static str> {
    if url.scheme() != "https" {
        return None;
    }
    let host = url.host_str()?;
    let is_domain = |domain: &str| {
        host == domain
            || host
                .strip_suffix(domain)
                .is_some_and(|prefix| prefix.ends_with('.'))
    };
    if is_domain("netflix.com") {
        Some("netflix")
    } else if is_domain("primevideo.com")
        || (matches!(host, "www.amazon.co.jp" | "www.amazon.com")
            && url.path().starts_with("/gp/video"))
    {
        Some("prime-video")
    } else if is_domain("disneyplus.com") {
        Some("disney-plus")
    } else if is_domain("hulu.jp") {
        Some("hulu")
    } else if is_domain("tv.apple.com") {
        Some("apple-tv")
    } else if is_domain("unext.jp") {
        Some("u-next")
    } else {
        None
    }
}

#[derive(Deserialize)]
struct Report {
    title: Option<String>,
}

pub(crate) fn record(window: &WebviewWindow, title: &str) {
    let Some(data) = title.strip_prefix(PREFIX).filter(|data| data.len() < 2048) else {
        return;
    };
    let Some(service) = window.url().ok().as_ref().and_then(provider) else {
        return;
    };
    if window.label().strip_prefix("video-mini-") != Some(service) {
        return;
    }
    let Ok(report) = serde_json::from_str::<Report>(data) else {
        return;
    };
    let Ok(mut titles) = TITLES.get_or_init(Mutex::default).lock() else {
        return;
    };
    let title = report.title.as_deref().unwrap_or("").trim();
    if title.is_empty() {
        titles.remove(service);
    } else {
        titles.insert(service, (Instant::now(), title.chars().take(180).collect()));
    }
}

#[tauri::command]
pub(crate) async fn video_titles(window: WebviewWindow) -> HashMap<&'static str, String> {
    if !window.label().starts_with("dock-") {
        return HashMap::new();
    }
    let snapshots = {
        let Ok(mut titles) = TITLES.get_or_init(Mutex::default).lock() else {
            return HashMap::new();
        };
        titles.retain(|_, (seen, _)| seen.elapsed() < Duration::from_secs(12));
        titles
            .iter()
            .map(|(&service, (_, title))| (service, title.clone()))
            .collect::<Vec<_>>()
    };
    use tauri::Manager;
    let mut titles = snapshots
        .into_iter()
        .filter(|(service, _)| {
            window
                .app_handle()
                .get_webview_window(&format!("video-mini-{service}"))
                .and_then(|panel| panel.url().ok())
                .as_ref()
                .and_then(provider)
                == Some(*service)
        })
        .collect::<HashMap<_, _>>();
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    if let Ok(profile) = window.app_handle().path().app_data_dir() {
        for service in ["netflix", "prime-video", "disney-plus", "hulu", "u-next", "apple-tv"] {
            let path = profile.join("Chromium").join(format!("video-title-{service}.json"));
            let fresh = std::fs::metadata(&path).ok().is_some_and(|file| {
                file.len() <= 2048 && file.modified().ok().and_then(|time| time.elapsed().ok())
                    .is_some_and(|age| age < Duration::from_secs(12))
            });
            if fresh {
                if let Some(title) = std::fs::read(path).ok()
                    .and_then(|data| serde_json::from_slice::<Report>(&data).ok())
                    .and_then(|report| report.title).filter(|title| !title.trim().is_empty())
                {
                    titles.insert(service, title.chars().take(180).collect());
                }
            }
        }
    }
    titles
}
