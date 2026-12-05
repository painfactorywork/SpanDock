use std::{process::{Child,Command},sync::Mutex};
use windows::{core::w,Win32::{Foundation::{CloseHandle,HWND,LPARAM},System::Threading::{OpenProcess,WaitForSingleObject,PROCESS_SYNCHRONIZE},UI::{Shell::{SHAppBarMessage,APPBARDATA,ABM_GETSTATE,ABM_SETSTATE,ABS_AUTOHIDE},WindowsAndMessaging::{FindWindowExW,GetWindowThreadProcessId,GetShellWindow,IsWindowVisible,ShowWindow,SW_HIDE,SW_SHOWNA}}}};
struct Saved { state:u32, windows:Vec<(isize,bool)>, watchdog:Child }
static SAVED:Mutex<Option<Saved>>=Mutex::new(None);
fn windows()->Vec<(isize,bool)> {
    let mut explorer=0;unsafe{GetWindowThreadProcessId(GetShellWindow(),Some(&mut explorer));}
    let mut found=Vec::new();
    for class in [w!("Shell_TrayWnd"),w!("Shell_SecondaryTrayWnd")] {
        let mut after=None;
        while let Ok(hwnd)=unsafe{FindWindowExW(None,after,class,None)} {
            after=Some(hwnd);let mut pid=0;unsafe{GetWindowThreadProcessId(hwnd,Some(&mut pid));}
            if pid==explorer {found.push((hwnd.0 as isize,unsafe{IsWindowVisible(hwnd)}.as_bool()));}
        }
    }
    found
}
fn restore(state:u32,original:&[(isize,bool)]) {
    let current=windows();
    for (handle,visible) in original {
        if current.iter().any(|(h,_)|h==handle) {unsafe{let _=ShowWindow(HWND(*handle as _),if *visible{SW_SHOWNA}else{SW_HIDE});}}
    }
    let mut data=APPBARDATA{cbSize:std::mem::size_of::<APPBARDATA>() as u32,lParam:LPARAM(state as isize),..Default::default()};
    unsafe{SHAppBarMessage(ABM_SETSTATE,&mut data);}
}
pub fn set_hidden(hidden:bool)->Result<(),String> {
    let mut saved=SAVED.lock().map_err(|_|"タスクバー状態を取得できません")?;
    if !hidden {
        if let Some(mut old)=saved.take(){restore(old.state,&old.windows);let _=old.watchdog.kill();let _=old.watchdog.wait();}
        return Ok(());
    }
    if let Some(old)=saved.as_mut(){
        for(handle,visible)in windows(){
            if !old.windows.iter().any(|(h,_)|*h==handle){old.windows.push((handle,visible));}
            if visible {
                unsafe { let _ = ShowWindow(HWND(handle as _), SW_HIDE); }
            }
        }
        let mut data = APPBARDATA {
            cbSize: std::mem::size_of::<APPBARDATA>() as u32,
            ..Default::default()
        };
        let current = unsafe { SHAppBarMessage(ABM_GETSTATE, &mut data) } as u32;
        if current & ABS_AUTOHIDE == 0 {
            data.lParam = LPARAM((current | ABS_AUTOHIDE) as isize);
            unsafe { SHAppBarMessage(ABM_SETSTATE, &mut data); }
        }
        return Ok(());
    }
    let found=windows();if found.is_empty(){return Err("Windowsのタスクバーが見つかりません".into());}
    let mut data=APPBARDATA{cbSize:std::mem::size_of::<APPBARDATA>() as u32,..Default::default()};
    let state=unsafe{SHAppBarMessage(ABM_GETSTATE,&mut data)} as u32;
    let packed=found.iter().map(|(h,v)|format!("{}:{}",h,u8::from(*v))).collect::<Vec<_>>().join(",");
    let watchdog=Command::new(std::env::current_exe().map_err(|e|e.to_string())?).args(["--taskbar-watchdog",&std::process::id().to_string(),&state.to_string(),&packed]).spawn().map_err(|e|e.to_string())?;
    data.lParam=LPARAM((state|ABS_AUTOHIDE) as isize);unsafe{SHAppBarMessage(ABM_SETSTATE,&mut data);}
    for(handle,_)in &found{unsafe{let _=ShowWindow(HWND(*handle as _),SW_HIDE);}}
    *saved=Some(Saved{state,windows:found,watchdog});Ok(())
}
pub fn restore_for_exit() -> Result<(), String> {
    set_hidden(false)?;
    let current = windows();
    let primary = unsafe { FindWindowExW(None, None, w!("Shell_TrayWnd"), None) }.ok();
    if let Some((handle, false)) = current.into_iter().find(|(handle, _)| {
        primary.is_some_and(|window| window.0 as isize == *handle)
    }) {
        unsafe { let _ = ShowWindow(HWND(handle as _), SW_SHOWNA); }
    }
    Ok(())
}
pub fn watchdog_entry()->bool {
    let args:Vec<_>=std::env::args().collect();
    if args.get(1).map(String::as_str)!=Some("--taskbar-watchdog"){return false;}
    if let (Some(pid),Some(state),Some(packed))=(args.get(2).and_then(|x|x.parse::<u32>().ok()),args.get(3).and_then(|x|x.parse::<u32>().ok()),args.get(4)) {
        let original:Vec<_>=packed.split(',').filter_map(|x|{let(h,v)=x.split_once(':')?;Some((h.parse::<isize>().ok()?,v=="1"))}).collect();
        // Failure to open the parent does not mean it exited. Restoring here
        // used to immediately undo the hide operation in restricted launches.
        let exited=unsafe{if let Ok(process)=OpenProcess(PROCESS_SYNCHRONIZE,false,pid){let result=WaitForSingleObject(process,u32::MAX);let _=CloseHandle(process);result.0==0}else{false}};
        if exited{restore(state,&original);}
    }
    true
}
