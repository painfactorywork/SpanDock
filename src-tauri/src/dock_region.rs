use std::mem::size_of;
use tauri::WebviewWindow;
use windows::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, WPARAM},
    System::Threading::GetCurrentThreadId,
    Graphics::{
        Dwm::{DwmFlush,DwmSetWindowAttribute,DWMNCRP_DISABLED,DWMWA_BORDER_COLOR,DWMWA_CLOAK,
            DWMWA_NCRENDERING_POLICY,DWMWA_TRANSITIONS_FORCEDISABLED},
        Gdi::{CombineRgn, CreateRectRgn, DeleteObject, SetWindowRgn, HGDIOBJ, RGN_OR},
    },
    UI::{Shell::{DefSubclassProc, GetWindowSubclass, RemoveWindowSubclass, SetWindowSubclass}, WindowsAndMessaging::{
        GetWindowLongW,GetWindowThreadProcessId,SetWindowLongW,SetWindowPos,GWL_STYLE,STYLESTRUCT,
        WM_NCACTIVATE,WM_NCCALCSIZE,WM_NCDESTROY,WM_NCPAINT,WM_STYLECHANGING,WS_CAPTION,WS_SYSMENU,WS_THICKFRAME,
        WS_MINIMIZEBOX,WS_MAXIMIZEBOX,SWP_FRAMECHANGED,SWP_NOACTIVATE,SWP_NOMOVE,SWP_NOSIZE,SWP_NOZORDER,
    }},
};

use crate::{Settings, StackPanelRegion};

fn icon_size(cfg: &Settings) -> u32 {
    cfg.icon_size.clamp(24, 128)
}

pub fn idle_height(cfg: &Settings) -> u32 {
    cfg.height.clamp(28, 160).max(icon_size(cfg) + 12).max(44)
        + cfg.padding_top.min(64) + cfg.padding_bottom.min(64)
}

pub fn window_height(cfg: &Settings) -> u32 {
    (idle_height(cfg)+200).max(icon_size(cfg) * 5 + 24 + cfg.padding_top.min(64) + cfg.padding_bottom.min(64))
}

pub fn cloak_window(window: &WebviewWindow, cloaked: bool) -> Result<(), String> {
    let hwnd = window.hwnd().map_err(|error| error.to_string())?;
    let value = i32::from(cloaked);
    unsafe { DwmSetWindowAttribute(hwnd, DWMWA_CLOAK, (&value as *const i32).cast(), size_of::<i32>() as u32) }
        .map_err(|error| error.to_string())
}

/// Shows an internal panel from its owning UI thread.
pub fn show_borderless(window: &WebviewWindow, focus: bool) -> Result<(), String> {
    let hidden = !window.is_visible().map_err(|error| error.to_string())?;
    let cloaked = hidden && cloak_window(window, true).is_ok();
    let result = (|| {
        remove_native_frame(window)?;
        window.show().map_err(|error| error.to_string())?;
        if focus {
            window.set_focus().map_err(|error| error.to_string())?;
        }
        // Showing and focusing can change the non-client area.
        remove_native_frame(window)
    })();
    if cloaked {
        let _ = unsafe { DwmFlush() };
        let uncloaked = cloak_window(window, false);
        result.and(uncloaked)
    } else {
        result
    }
}

const FRAME_SUBCLASS: usize = 1;
const FRAME_STYLE: u32 = WS_CAPTION.0 | WS_SYSMENU.0 | WS_THICKFRAME.0 | WS_MINIMIZEBOX.0 | WS_MAXIMIZEBOX.0;

unsafe extern "system" fn borderless_window_proc(
    hwnd: HWND, message: u32, wparam: WPARAM, lparam: LPARAM, id: usize, _: usize,
) -> LRESULT {
    match message {
        WM_NCCALCSIZE | WM_NCPAINT => return LRESULT(0),
        WM_NCACTIVATE => return LRESULT(1),
        WM_STYLECHANGING if wparam.0 as i32 == GWL_STYLE.0 && lparam.0 != 0 => unsafe {
            (*(lparam.0 as *mut STYLESTRUCT)).styleNew &= !FRAME_STYLE;
        },
        WM_NCDESTROY => unsafe { let _ = RemoveWindowSubclass(hwnd, Some(borderless_window_proc), id); },
        _ => {}
    }
    unsafe { DefSubclassProc(hwnd, message, wparam, lparam) }
}

fn install_borderless_window_proc(hwnd: HWND) {
    let mut data = 0;
    unsafe {
        if !GetWindowSubclass(hwnd, Some(borderless_window_proc), FRAME_SUBCLASS, Some(&mut data)).as_bool()
            && SetWindowSubclass(hwnd, Some(borderless_window_proc), FRAME_SUBCLASS, 0).as_bool()
        {
            let _ = SetWindowPos(hwnd,None,0,0,0,0,
                SWP_FRAMECHANGED|SWP_NOACTIVATE|SWP_NOMOVE|SWP_NOSIZE|SWP_NOZORDER);
        }
    }
}

pub fn remove_native_frame(window: &WebviewWindow) -> Result<(),String> {
    let hwnd=window.hwnd().map_err(|error|error.to_string())?;
    if unsafe { GetCurrentThreadId() == GetWindowThreadProcessId(hwnd, None) } {
        install_borderless_window_proc(hwnd);
    } else {
        let handle = hwnd.0 as usize;
        let _ = window.run_on_main_thread(move || install_borderless_window_proc(HWND(handle as _)));
    }
    unsafe {
        let style=GetWindowLongW(hwnd,GWL_STYLE);
        SetWindowLongW(hwnd,GWL_STYLE,style&!(FRAME_STYLE as i32));
        let disable_transitions = 1_i32;
        let _ = DwmSetWindowAttribute(hwnd, DWMWA_TRANSITIONS_FORCEDISABLED,
            (&disable_transitions as *const i32).cast(), size_of::<i32>() as u32);
        let policy=DWMNCRP_DISABLED.0;
        let _=DwmSetWindowAttribute(hwnd,DWMWA_NCRENDERING_POLICY,(&policy as *const i32).cast(),size_of::<i32>() as u32);
        let no_border=0xffff_fffe_u32;
        let _=DwmSetWindowAttribute(hwnd,DWMWA_BORDER_COLOR,(&no_border as *const u32).cast(),size_of::<u32>() as u32);
        SetWindowPos(hwnd,None,0,0,0,0,SWP_FRAMECHANGED|SWP_NOACTIVATE|SWP_NOMOVE|SWP_NOSIZE|SWP_NOZORDER)
            .map_err(|error|error.to_string())
    }
}

pub(crate) fn resize_stack_canvas(window: &WebviewWindow, x: i32, y: i32, width: u32, height: u32) -> Result<(), String> {
    let hwnd = window.hwnd().map_err(|error| error.to_string())?;
    unsafe { SetWindowPos(hwnd, None, x, y, width as i32, height as i32, SWP_NOACTIVATE | SWP_NOZORDER) }
        .map_err(|error| error.to_string())
}

pub fn apply(window: &WebviewWindow, cfg: &Settings, bounds: Option<(f64,f64)>, headroom: Option<f64>, panel: Option<StackPanelRegion>) -> Result<u32, String> {
    let hwnd = window.hwnd().map_err(|error| error.to_string())?;
    let size = window.outer_size().map_err(|error| error.to_string())?;
    let scale = window.scale_factor().map_err(|error| error.to_string())?;
    let width = size.width as i32;
    let height = size.height as i32;
    let idle = idle_height(cfg);
    let mut visible_height = idle;
    if bounds.is_some() {
        let factor = cfg.hover_scale.clamp(1.0, 5.0);
        let icon = f64::from(icon_size(cfg));
        let widget_height=(44.0*factor.min(1.6)+12.0).ceil() as u32;
        visible_height = (((icon * factor + 24.0).ceil() as u32).max(widget_height) + cfg.padding_top.min(64) + cfg.padding_bottom.min(64)).max(idle);
        if let Some(needed)=headroom.filter(|value|value.is_finite()&&*value>=0.0) {
            visible_height=visible_height.max(needed.ceil() as u32);
        }
    }
    let anchored=|logical:u32|{
        let pixels=((f64::from(logical)*scale).round() as i32).clamp(0,height);
        if cfg.edge=="top"{(0,pixels)}else{(height-pixels,height)}
    };
    let (top,bottom)=anchored(idle);
    let region=unsafe {CreateRectRgn(0,top,width,bottom)};
    if region.is_invalid(){
        return Err("ドックの表示領域を作成できません".into());
    }
    if let Some((left,right))=bounds.filter(|_|panel.is_some()||visible_height>idle){
        let padding=if panel.is_some(){0.0}else if headroom.is_some(){12.0}else{
            12.0+(f64::from(cfg.hover_range.clamp(30,300))+f64::from(icon_size(cfg))/2.0)
                *(cfg.hover_scale.clamp(1.0,5.0)-1.0)
        };
        let left=(((left-padding)*scale).floor() as i32).clamp(0,width);
        let right=(((right+padding)*scale).ceil() as i32).clamp(0,width);
        if right>left {
            let (top,bottom)=panel.map_or_else(||anchored(visible_height),|panel|{
                let idle_pixels=(f64::from(idle)*scale).round() as i32;
                panel.vertical_bounds(height,idle_pixels,cfg.edge=="top",scale)
            });
            let extra=unsafe {CreateRectRgn(left,top,right,bottom)};
            let combined=if extra.is_invalid(){false}else{unsafe {
                let result=CombineRgn(Some(region),Some(region),Some(extra),RGN_OR).0!=0;
                let _=DeleteObject(HGDIOBJ(extra.0));
                result
            }};
            if !combined{
                unsafe {let _=DeleteObject(HGDIOBJ(region.0));}
                return Err("拡大時の表示領域を作成できません".into());
            }
        }
    }

    // Windows owns the region after a successful SetWindowRgn call.
    if unsafe { SetWindowRgn(HWND(hwnd.0), Some(region), true) } == 0 {
        unsafe { let _ = DeleteObject(HGDIOBJ(region.0)); }
        return Err("ドックの表示領域を更新できません".into());
    }
    Ok(visible_height)
}
