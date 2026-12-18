use crate::{Settings, StackPanelRegion};
use std::{
    collections::HashMap,
    sync::{Mutex, OnceLock},
    time::Duration,
};
use tauri::{AppHandle, LogicalPosition, Manager, WebviewWindow};

#[derive(Clone, Copy)]
struct Region {
    idle: u32,
    at_top: bool,
    extra: Option<(f64, f64, f64)>,
    panel: Option<StackPanelRegion>,
}

fn regions() -> &'static Mutex<HashMap<String, Region>> {
    static REGIONS: OnceLock<Mutex<HashMap<String, Region>>> = OnceLock::new();
    REGIONS.get_or_init(Mutex::default)
}

pub(crate) fn remove_native_frame(window: &WebviewWindow) -> Result<(), String> {
    window.set_decorations(false).map_err(|error| error.to_string())
}

pub(crate) fn idle_height(settings: &Settings) -> u32 {
    settings.height.clamp(28, 160).max(settings.icon_size + 12).max(44)
        + settings.padding_top.min(64) + settings.padding_bottom.min(64)
}

pub(crate) fn apply(
    window: &WebviewWindow,
    settings: &Settings,
    bounds: Option<(f64, f64)>,
    headroom: Option<f64>,
    panel: Option<StackPanelRegion>,
) -> Result<u32, String> {
    let idle = idle_height(settings);
    let height = headroom.filter(|value| value.is_finite() && *value > 0.0)
        .unwrap_or(f64::from(settings.icon_size) * settings.hover_scale.clamp(1.0, 5.0) + 24.0);
    let padding = if panel.is_some() { 0.0 } else { 12.0 };
    let extra = bounds.map(|(left, right)| (left - padding, right + padding, height.max(f64::from(idle))));
    let mut regions = regions().lock().map_err(|error| error.to_string())?;
    if !regions.contains_key(window.label()) {
        window.set_ignore_cursor_events(true).map_err(|error| error.to_string())?;
    }
    regions.insert(
        window.label().to_owned(),
        Region { idle, at_top: settings.edge == "top", extra, panel },
    );
    Ok(idle)
}

pub(crate) fn show_borderless(window: &WebviewWindow, focus: bool) -> Result<(), String> {
    window.show().map_err(|error| error.to_string())?;
    if focus { window.set_focus().map_err(|error| error.to_string())?; }
    Ok(())
}

impl Region {
    fn accepts(self, x: f64, y: f64, width: f64, height: f64, scale: f64) -> bool {
        if !(0.0..width).contains(&x) || !(0.0..height).contains(&y) { return false; }
        let idle = (f64::from(self.idle) * scale).round();
        let edge_y = if self.at_top { y } else { height - y };
        if edge_y <= idle { return true; }
        self.extra.is_some_and(|(left, right, extra_height)| {
            if !(left * scale..right * scale).contains(&x) { return false; }
            if let Some(panel) = self.panel {
                let (top, bottom) = panel.vertical_bounds(height as i32, idle as i32, self.at_top, scale);
                (f64::from(top)..f64::from(bottom)).contains(&y)
            } else {
                edge_y <= extra_height * scale
            }
        })
    }
}

pub(crate) fn desktop_cursor(app: &AppHandle) -> tauri::Result<LogicalPosition<f64>> {
    // Tao reports the global cursor in primary-display pixels. AppKit and
    // monitor_from_point use desktop points regardless of the display scale.
    let scale = app.primary_monitor()?.map_or(1.0, |monitor| monitor.scale_factor());
    Ok(app.cursor_position()?.to_logical(scale))
}

// AppKit's click-through setting applies to the full window. Limit pointer
// capture to the dock strip and the currently open hover or stack region.
pub(crate) fn watch_pointer(app: AppHandle) {
    std::thread::spawn(move || {
        let mut last = HashMap::new();
        loop {
            std::thread::sleep(Duration::from_millis(32));
            let Ok(pointer) = desktop_cursor(&app) else { continue; };
            let windows = app.webview_windows();
            let entries = if let Ok(mut map) = regions().lock() {
                map.retain(|label, _| windows.contains_key(label));
                map.clone()
            } else { continue; };
            last.retain(|label, _| entries.contains_key(label));
            for (label, region) in entries {
                let Some(window) = windows.get(&label) else { continue; };
                let (Ok(position), Ok(size), Ok(scale)) =
                    (window.outer_position(), window.outer_size(), window.scale_factor()) else { continue; };
                let pointer = pointer.to_physical::<f64>(scale);
                let ignore = !region.accepts(
                    pointer.x - f64::from(position.x), pointer.y - f64::from(position.y),
                    f64::from(size.width), f64::from(size.height), scale,
                );
                if last.get(&label) != Some(&ignore) && window.set_ignore_cursor_events(ignore).is_ok() {
                    last.insert(label, ignore);
                }
            }
        }
    });
}
