//! Windows-only: reserve a strip of the desktop work area for the dock, like
//! the taskbar does. Uses a raw window handle (version-independent) so it does
//! not depend on which `windows` crate version Tauri pulls in.

#![cfg(windows)]

use std::{collections::HashMap, sync::{Mutex, OnceLock}};
use raw_window_handle::{HasWindowHandle, RawWindowHandle};
use tauri::{Runtime, WebviewWindow};
use windows::{core::w, Win32::Foundation::{COLORREF, HINSTANCE, HWND, LPARAM, LRESULT, RECT, WPARAM}};
use windows::Win32::System::{LibraryLoader::GetModuleHandleW, Threading::GetCurrentThreadId};
use windows::Win32::UI::{
    Shell::{SHAppBarMessage, ABE_BOTTOM, ABE_TOP, ABM_NEW, ABM_QUERYPOS, ABM_REMOVE, ABM_SETPOS, APPBARDATA},
    WindowsAndMessaging::{CreateWindowExW, DefWindowProcW, DestroyWindow, GetWindowThreadProcessId,
        LWA_ALPHA, MoveWindow, PostMessageW, RegisterClassW, SetLayeredWindowAttributes, ShowWindow,
        SW_SHOWNOACTIVATE, WM_APP, WM_CLOSE, WM_DESTROY, WNDCLASSW, WS_EX_LAYERED, WS_EX_NOACTIVATE,
        WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT, WS_POPUP},
};

fn hwnd_of<R: Runtime>(win: &WebviewWindow<R>) -> Option<HWND> {
    let handle = win.window_handle().ok()?;
    match handle.as_raw() {
        RawWindowHandle::Win32(h) => Some(HWND(h.hwnd.get() as *mut core::ffi::c_void)),
        _ => None,
    }
}

fn data(hwnd: HWND, rc: RECT) -> APPBARDATA {
    APPBARDATA {
        cbSize: std::mem::size_of::<APPBARDATA>() as u32,
        hWnd: hwnd,
        uCallbackMessage: WM_APP + 71,
        uEdge: ABE_BOTTOM,
        rc,
        lParam: LPARAM(0),
    }
}

#[derive(Clone, Copy)]
struct Reservation { hwnd: isize, bounds: [i32;5], at_top: bool, edge: i32 }

fn reservations() -> &'static Mutex<HashMap<isize, Reservation>> {
    static RESERVATIONS: OnceLock<Mutex<HashMap<isize, Reservation>>> = OnceLock::new();
    RESERVATIONS.get_or_init(Mutex::default)
}

unsafe extern "system" fn reservation_window_proc(hwnd: HWND, message: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if message == WM_DESTROY {
        systray_util::with_native_taskbar(|| SHAppBarMessage(ABM_REMOVE, &mut data(hwnd, RECT::default())));
    }
    DefWindowProcW(hwnd, message, wparam, lparam)
}

// Explorer uses the native appbar bounds as well as the proposed strip. The dock
// webview is taller than that strip to give hover animations room to grow.
fn create_reservation_window(rc: RECT) -> Option<HWND> {
    static CLASS_REGISTERED: OnceLock<bool> = OnceLock::new();
    let instance = HINSTANCE(unsafe { GetModuleHandleW(None).ok()? }.0);
    let class = w!("SpanDock.WorkAreaReservation");
    if !CLASS_REGISTERED.get_or_init(|| {
        let info = WNDCLASSW { hInstance: instance, lpszClassName: class, lpfnWndProc: Some(reservation_window_proc), ..Default::default() };
        unsafe { RegisterClassW(&info) != 0 }
    }) {
        return None;
    }
    unsafe {
        let hwnd = CreateWindowExW(
            WS_EX_LAYERED | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TRANSPARENT,
            class, w!(""), WS_POPUP, rc.left, rc.top, rc.right-rc.left, rc.bottom-rc.top,
            None, None, Some(instance), None,
        ).ok()?;
        if SetLayeredWindowAttributes(hwnd, COLORREF(0), 1, LWA_ALPHA).is_err() {
            let _ = DestroyWindow(hwnd);
            return None;
        }
        let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        Some(hwnd)
    }
}

pub fn reserve<R: Runtime>(win: &WebviewWindow<R>, left: i32, top: i32, width: i32, height: i32, strip: i32, at_top: bool) -> Option<i32> {
    let strip = strip.clamp(0, height);
    let rc = if at_top {
        RECT { left, top, right: left + width, bottom: top + strip }
    } else {
        RECT { left, top: top + height - strip, right: left + width, bottom: top + height }
    };
    let owner = hwnd_of(win)?;
    let bounds=[left,top,width,height,strip];
    let previous=reservations().lock().unwrap_or_else(|e|e.into_inner()).get(&(owner.0 as isize)).copied();
    if let Some(previous)=previous {
        if previous.bounds==bounds && previous.at_top==at_top {return Some(previous.edge);}
        remove(win);
    }
    let hwnd = create_reservation_window(rc)?;
    let mut d = data(hwnd, rc);
    d.uEdge = if at_top { ABE_TOP } else { ABE_BOTTOM };
    let registered = systray_util::with_native_taskbar(|| unsafe {
        if SHAppBarMessage(ABM_NEW, &mut d) == 0 {
            return false;
        }
        SHAppBarMessage(ABM_QUERYPOS, &mut d);
        if at_top {
            d.rc.bottom = d.rc.top + strip;
        } else {
            d.rc.top = d.rc.bottom - strip;
        }
        SHAppBarMessage(ABM_SETPOS, &mut d) != 0
    });
    unsafe {
        if !registered || MoveWindow(hwnd,d.rc.left,d.rc.top,d.rc.right-d.rc.left,d.rc.bottom-d.rc.top,false).is_err()
        {
            let _ = DestroyWindow(hwnd);
            return None;
        }
    }
    reservations().lock().unwrap_or_else(|error|error.into_inner()).insert(owner.0 as isize, Reservation { hwnd:hwnd.0 as isize,bounds,at_top,edge:if at_top {d.rc.top} else {d.rc.bottom} });
    Some(if at_top { d.rc.top } else { d.rc.bottom })
}

pub fn remove<R: Runtime>(win: &WebviewWindow<R>) {
    let Some(owner) = hwnd_of(win) else { return; };
    let reservation = reservations().lock().unwrap_or_else(|error|error.into_inner()).remove(&(owner.0 as isize));
    let Some(reservation) = reservation else { return; };
    let hwnd = HWND(reservation.hwnd as _);
    unsafe {
        if GetWindowThreadProcessId(hwnd, None) == GetCurrentThreadId() {
            let _ = DestroyWindow(hwnd);
        } else {
            let _ = PostMessageW(Some(hwnd), WM_CLOSE, WPARAM(0), LPARAM(0));
        }
    }
}
