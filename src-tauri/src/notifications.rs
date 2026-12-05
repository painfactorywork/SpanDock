use std::sync::Mutex;
use tauri::{Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const WIDTH: f64 = 378.0;
const HEIGHT: f64 = 132.0;

#[tauri::command]
pub async fn show_dock_notification(owner: WebviewWindow, count: usize) -> Result<(), String> {
    if count == 0 || !owner.label().starts_with("dock-") {
        return Ok(());
    }
    let app = owner.app_handle();
    let label = "notifications-toast";
    let popup = if let Some(window) = app.get_webview_window(label) {
        window
    } else {
        crate::widget_popup::begin_panel_load(label)?;
        WebviewWindowBuilder::new(app, label, WebviewUrl::App("notifications.html".into()))
            .title("SpanDock 通知")
            .inner_size(WIDTH, HEIGHT)
            .decorations(false)
            .transparent(true)
            .background_color(tauri::window::Color(0,0,0,0))
            .always_on_top(true)
            .skip_taskbar(true)
            .resizable(false)
            .shadow(false)
            .visible(false)
            .focused(false)
            .focusable(false)
            .initialization_script(crate::widget_popup::CONTENT_READY_SCRIPT)
            .initialization_script(format!("window.__DD_NOTIFICATION_COUNT = {count};"))
            .disable_drag_drop_handler()
            .build()
            .map_err(|error| error.to_string())?
    };
    if let Some(monitor) = owner.current_monitor().map_err(|error| error.to_string())? {
        let state = app.state::<Mutex<crate::Settings>>();
        let settings = state.lock().map_err(|error| error.to_string())?;
        let scale = monitor.scale_factor();
        let pixels = |logical: f64| (logical * scale).round() as i32;
        let area = monitor.work_area();
        let padding = pixels(12.0);
        let width = pixels(WIDTH).min((area.size.width as i32 - 2 * padding).max(1));
        let height = pixels(HEIGHT).min((area.size.height as i32 - 2 * padding).max(1));
        let bottom = area.position.y + area.size.height as i32;
        let bottom = if settings.edge == "bottom" {
            bottom.min(monitor.position().y + monitor.size().height as i32
                - pixels(f64::from(settings.height) + f64::from(settings.margin)))
        } else {
            bottom
        };
        let x = area.position.x + area.size.width as i32 - width - padding;
        let y = (bottom - height - padding).max(area.position.y + padding);
        drop(settings);
        popup.set_position(PhysicalPosition::new(x, y)).map_err(|error| error.to_string())?;
        popup.set_size(PhysicalSize::new(width as u32, height as u32)).map_err(|error| error.to_string())?;
    }
    crate::widget_popup::reveal_local_panel(&popup,Some(("dock-notification",(count as u64).into())),false)
}

#[tauri::command]
pub async fn open_dock_notifications(owner: WebviewWindow, x: f64, y: f64) -> Result<(), String> {
    crate::widget_popup::show_data_panel(
        &owner, (x, y), "notifications", "SpanDock 通知履歴",
        (440.0, 420.0), "notification-history-opened",
    )
}
