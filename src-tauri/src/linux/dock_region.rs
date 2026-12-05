use crate::{Settings, StackPanelRegion};
use gio::prelude::ObjectExt;
use gtk::gdk::prelude::MonitorExt;
use gtk::{
    gdk,
    prelude::{GtkWindowExt, WidgetExt},
};
use std::{cell::RefCell, rc::Rc, sync::Mutex};
use tauri::{Manager, WebviewWindow};

pub(crate) fn idle_height(settings: &Settings) -> u32 {
    settings
        .height
        .clamp(28, 160)
        .max(settings.icon_size.clamp(24, 128) + 12)
        .max(44)
        + settings.padding_top.min(64)
        + settings.padding_bottom.min(64)
}

pub(crate) fn window_height(settings: &Settings) -> u32 {
    (idle_height(settings) + 200).max(
        settings.icon_size.clamp(24, 128) * 5
            + 24
            + settings.padding_top.min(64)
            + settings.padding_bottom.min(64),
    )
}

pub(crate) fn apply(
    window: &WebviewWindow,
    settings: &Settings,
    bounds: Option<(f64, f64)>,
    headroom: Option<f64>,
    panel: Option<StackPanelRegion>,
) -> Result<u32, String> {
    let strip = idle_height(settings);
    let at_top = settings.edge == "top";
    let scale = settings.hover_scale.clamp(1.0, 5.0);
    let icon = f64::from(settings.icon_size.clamp(24, 128));
    let padding = 12.0
        + if headroom.is_some() {
            0.0
        } else {
            (f64::from(settings.hover_range.clamp(30, 300)) + icon / 2.0) * (scale - 1.0)
        };
    let height = (icon * scale + 24.0)
        .max(44.0 * scale.min(1.6) + 12.0)
        .ceil() as u32
        + settings.padding_top.min(64)
        + settings.padding_bottom.min(64);
    let needed = headroom
        .filter(|value| value.is_finite() && *value >= 0.0)
        .unwrap_or(0.0)
        .ceil() as u32;
    let expanded = bounds.map(|(left, right)| {
        (
            (left - if panel.is_some(){0.0}else{padding}).floor() as i32,
            (right + if panel.is_some(){0.0}else{padding}).ceil() as i32,
            height.max(needed).max(strip),
        )
    });
    let dock = window.clone();
    window
        .run_on_main_thread(move || {
            if let Err(error) = shape(&dock, strip, at_top, expanded, panel) {
                crate::window_trace(dock.app_handle(), &format!("dock shape: {error}"));
            }
        })
        .map_err(|error| error.to_string())?;
    Ok(strip)
}

fn shape(
    window: &WebviewWindow,
    strip: u32,
    at_top: bool,
    expanded: Option<(i32, i32, u32)>,
    panel: Option<StackPanelRegion>,
) -> Result<(), String> {
    let gtk = window.gtk_window().map_err(|error| error.to_string())?;
    let scale = window.scale_factor().map_err(|error| error.to_string())?;
    let size = window.inner_size().map_err(|error| error.to_string())?;
    let width = (f64::from(size.width) / scale).round() as i32;
    let height = (f64::from(size.height) / scale).round() as i32;
    let rect = |left, right, logical: u32| {
        let visible = (logical as i32).clamp(0, height);
        gtk::cairo::RectangleInt::new(
            left,
            if at_top { 0 } else { height - visible },
            right - left,
            visible,
        )
    };
    let region = gtk::cairo::Region::create_rectangle(&gtk::cairo::RectangleInt::new(
        0,
        if at_top {
            0
        } else {
            (height - strip as i32).max(0)
        },
        width,
        (strip as i32).min(height),
    ));
    let canvas_height=height;
    if let Some((left, right, height)) = expanded {
        let left = left.clamp(0, width);
        let right = right.clamp(0, width);
        if left < right {
            region
                .union_rectangle(&panel.map_or_else(||rect(left, right, height), |panel|{
                    let (top,bottom)=panel.vertical_bounds(canvas_height,strip as i32,at_top,1.0);
                    gtk::cairo::RectangleInt::new(left,top,right-left,bottom-top)
                }))
                .map_err(|error| error.to_string())?;
        }
    }
    gtk.shape_combine_region(Some(&region));
    gtk.input_shape_combine_region(Some(&region));
    Ok(())
}

pub(crate) fn remove_native_frame(_window: &WebviewWindow) -> Result<(), String> {
    Ok(())
}

pub(crate) fn reserve_work_area(window: &WebviewWindow, settings: &Settings) -> tauri::Result<()> {
    let dock = window.clone();
    let enabled = settings.reserve_dock_space;
    let at_top = settings.edge == "top";
    let thickness = (idle_height(settings) + settings.margin) as i32;
    window.run_on_main_thread(move || {
        let Ok(gtk) = dock.gtk_window() else {
            return;
        };
        if gtk.is_mapped() {
            update_strut(&gtk, enabled, at_top, thickness);
        } else {
            let handler = Rc::new(RefCell::new(None));
            let on_map = Rc::clone(&handler);
            let signal = gtk.connect_map(move |gtk| {
                if let Some(signal) = on_map.borrow_mut().take() {
                    gtk.disconnect(signal);
                }
                update_strut(gtk, enabled, at_top, thickness);
            });
            *handler.borrow_mut() = Some(signal);
        }
    })
}

fn update_strut(gtk: &gtk::ApplicationWindow, enabled: bool, at_top: bool, thickness: i32) {
    let Some(client) = gtk.window() else {
        return;
    };
    let display = client.display();
    if display.type_().name() != "GdkX11Display" {
        return;
    }
    let Some(root) = client.screen().root_window() else {
        return;
    };
    let Some(monitor) = display.monitor_at_window(&client) else {
        return;
    };
    let (_, _, logical_width, logical_height) = root.geometry();
    let scale = root.scale_factor();
    let root_width = logical_width * scale;
    let root_height = logical_height * scale;
    let monitor = monitor.geometry();
    let (_, x, _) = client.origin();
    let (_, _, dock_width, _) = client.geometry();
    let edge = if at_top {
        monitor.y() == 0
    } else {
        monitor.y() + monitor.height() == logical_height
    };
    let partial = gdk::Atom::intern("_NET_WM_STRUT_PARTIAL");
    let legacy = gdk::Atom::intern("_NET_WM_STRUT");
    if !enabled || !edge || root_width <= 0 || root_height <= 0 {
        gdk::property_delete(&client, &partial);
        gdk::property_delete(&client, &legacy);
        return;
    }
    let mut values = [0; 12];
    let index = if at_top { 2 } else { 3 };
    let range = if at_top { 8 } else { 10 };
    values[index] = (thickness * scale).clamp(0, root_height) as _;
    values[range] = (x * scale).clamp(0, root_width - 1) as _;
    values[range + 1] = ((x + dock_width) * scale - 1).clamp(0, root_width - 1) as _;
    let cardinal = gdk::Atom::intern("CARDINAL");
    gdk::property_change(
        &client,
        &partial,
        &cardinal,
        32,
        gdk::PropMode::Replace,
        gdk::ChangeData::ULongs(&values),
    );
    gdk::property_change(
        &client,
        &legacy,
        &cardinal,
        32,
        gdk::PropMode::Replace,
        gdk::ChangeData::ULongs(&values[..4]),
    );
}

pub(crate) fn show_borderless(window: &WebviewWindow, focus: bool) -> Result<(), String> {
    if window.label().starts_with("dock-") {
        let gtk = window.gtk_window().map_err(|error| error.to_string())?;
        gtk.set_type_hint(gdk::WindowTypeHint::Dock);
    }
    window.show().map_err(|error| error.to_string())?;
    if window.label().starts_with("dock-") {
        let settings = window.state::<Mutex<Settings>>();
        let settings = settings.lock().map_err(|error| error.to_string())?;
        let strip = idle_height(&settings);
        shape(window, strip, settings.edge == "top", None, None)?;
    }
    if focus {
        window.set_focus().map_err(|error| error.to_string())?;
    }
    Ok(())
}
