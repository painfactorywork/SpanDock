use std::{collections::{HashMap, HashSet},path::Path,sync::{Mutex,OnceLock},time::{Duration,Instant}};
use serde::Serialize;
use tauri::{AppHandle, Emitter, WebviewWindow};
use windows::Win32::Graphics::Gdi::{MonitorFromWindow, MONITOR_DEFAULTTONEAREST};
use windows::{core::{BOOL,Interface,PCWSTR,PWSTR},Win32::{Foundation::{CloseHandle,HWND,LPARAM,WPARAM},Storage::Packaging::Appx::GetApplicationUserModelId,System::{Com::{CoCreateInstance,CoInitializeEx,CoUninitialize,IPersistFile,CLSCTX_INPROC_SERVER,COINIT_APARTMENTTHREADED,STGM_READ},Threading::{OpenProcess,QueryFullProcessImageNameW,PROCESS_QUERY_LIMITED_INFORMATION,PROCESS_NAME_WIN32}},UI::{Shell::{IShellLinkW,ShellLink},WindowsAndMessaging::*}}};
#[derive(Clone,Serialize)]
pub struct AppWindow {pub id:isize,pub title:String,pub process:String,pub app_id:String}
#[derive(Serialize)]
pub struct AppWindows {pub path:String,pub windows:Vec<AppWindow>,pub extra:bool,pub name:String}
static SNAPSHOT:OnceLock<Mutex<Option<(Instant,Vec<AppWindow>)>>>=OnceLock::new();
static TARGETS:OnceLock<Mutex<HashMap<String,String>>>=OnceLock::new();
pub(crate) unsafe fn process_info(pid:u32)->Option<(String,String)>{
 let handle=OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION,false,pid).ok()?;
 let mut path=vec![0u16;32768];let mut length=path.len()as u32;
 let path_ok=QueryFullProcessImageNameW(handle,PROCESS_NAME_WIN32,PWSTR(path.as_mut_ptr()),&mut length).is_ok();
 let mut app=vec![0u16;1024];let mut app_length=app.len()as u32;
 let app_id=if GetApplicationUserModelId(handle,&mut app_length,Some(PWSTR(app.as_mut_ptr()))).0==0{String::from_utf16_lossy(&app[..app_length.saturating_sub(1)as usize]).to_lowercase()}else{String::new()};
 let _=CloseHandle(handle);if !path_ok{return None;}Some((String::from_utf16_lossy(&path[..length as usize]).to_lowercase(),app_id))
}
unsafe extern "system" fn child_info(hwnd:HWND,parameter:LPARAM)->BOOL{
 let result=&mut *(parameter.0 as *mut Option<(String,String)>);let mut pid=0;GetWindowThreadProcessId(hwnd,Some(&mut pid));
 if let Some(info)=process_info(pid){if !info.1.is_empty(){*result=Some(info);return BOOL(0);}}
 BOOL(1)
}
unsafe extern "system" fn enumerate(hwnd:HWND,parameter:LPARAM)->BOOL{
 if (!IsWindowVisible(hwnd).as_bool()&&!IsIconic(hwnd).as_bool())||GetWindowTextLengthW(hwnd)==0{return BOOL(1);}
 let extended=GetWindowLongW(hwnd,GWL_EXSTYLE)as u32;
 if extended&WS_EX_TOOLWINDOW.0!=0{return BOOL(1);}

 let mut class=[0u16;128];let n=GetClassNameW(hwnd,&mut class);let class=String::from_utf16_lossy(&class[..n.max(0)as usize]);
 // A modal setup dialog can own the only actionable window while its owner is disabled.
 if let Ok(owner)=GetWindow(hwnd,GW_OWNER){
     let modal=class=="#32770" && !windows::Win32::UI::Input::KeyboardAndMouse::IsWindowEnabled(owner).as_bool();
     if !owner.is_invalid() && extended&WS_EX_APPWINDOW.0==0 && !modal{return BOOL(1);}
 }
 if ["Progman","WorkerW","Shell_TrayWnd","Shell_SecondaryTrayWnd","NotifyIconOverflowWindow"].contains(&class.as_str()){return BOOL(1);}
 let mut pid=0;GetWindowThreadProcessId(hwnd,Some(&mut pid));if pid==std::process::id(){return BOOL(1);}
 let Some((mut process,mut app_id))=process_info(pid)else{return BOOL(1);};
 if process.ends_with("\\applicationframehost.exe") {let mut child:Option<(String,String)>=None;let _=EnumChildWindows(Some(hwnd),Some(child_info),LPARAM(&mut child as *mut _ as isize));if let Some(info)=child{process=info.0;app_id=info.1;}}
 let mut title=vec![0u16;512];let length=GetWindowTextW(hwnd,&mut title);if length<=0{return BOOL(1);}
 let result=&mut *(parameter.0 as *mut Vec<AppWindow>);result.push(AppWindow{id:hwnd.0 as isize,title:String::from_utf16_lossy(&title[..length as usize]),process,app_id});BOOL(1)
}
fn collect_windows() -> Vec<AppWindow> {
 let mut windows = Vec::new();
 unsafe { let _ = EnumWindows(Some(enumerate), LPARAM(&mut windows as *mut _ as isize)); }
 windows
}
pub fn snapshot()->Vec<AppWindow>{
 let mut cache=SNAPSHOT.get_or_init(||Mutex::new(None)).lock().unwrap_or_else(|e|e.into_inner());
 if let Some((time,windows))=cache.as_ref(){if time.elapsed()<Duration::from_secs(2){return windows.clone();}}
 let windows=collect_windows();
 *cache=Some((Instant::now(),windows.clone()));windows
}
fn monitor_for(hwnd: HWND) -> isize {
    unsafe { MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST) }.0 as isize
}

pub fn watch_window_locations(app: AppHandle) {
    std::thread::spawn(move || {
        let mut previous = Vec::new();
        loop {
            let mut locations: Vec<_> = snapshot().into_iter()
                .map(|window| (window.id, monitor_for(HWND(window.id as _))))
                .collect();
            locations.sort_unstable();
            if locations != previous {
                previous = locations;
                let _ = app.emit("app-window-layout-changed", ());
            }
            std::thread::sleep(Duration::from_secs(1));
        }
    });
}
fn identity(path:&str)->String{
 let normalized=crate::app_icons::normalize_target(path);let path=normalized.as_str();
 if let Some(app)=path.strip_prefix("shell:AppsFolder\\"){return format!("aumid:{}",app.to_lowercase());}
 let cache=TARGETS.get_or_init(||Mutex::new(HashMap::new()));if let Some(target)=cache.lock().unwrap().get(path){return target.clone();}
 let mut target=path.to_lowercase();
 if target.ends_with(".lnk") {
  unsafe{let initialized=CoInitializeEx(None,COINIT_APARTMENTTHREADED).is_ok();
   if let Ok(link)=CoCreateInstance::<_,IShellLinkW>(&ShellLink,None,CLSCTX_INPROC_SERVER){
    if let Ok(file)=link.cast::<IPersistFile>(){let name:Vec<u16>=path.encode_utf16().chain(Some(0)).collect();
     if file.Load(PCWSTR(name.as_ptr()),STGM_READ).is_ok(){let mut buffer=vec![0u16;32768];if link.GetPath(&mut buffer,std::ptr::null_mut(),0).is_ok(){let n=buffer.iter().position(|c|*c==0).unwrap_or(buffer.len());if n>0{target=String::from_utf16_lossy(&buffer[..n]).to_lowercase();}}}
    }
   }
   if initialized{CoUninitialize();}
  }
 }
 cache.lock().unwrap().insert(path.into(),target.clone());target
}
#[derive(Serialize)]
pub struct TaskbarPin {
    name: String,
    path: String,
}

#[tauri::command]
pub async fn list_taskbar_pins(app: tauri::AppHandle, existing_paths: Vec<String>) -> Result<Vec<TaskbarPin>, String> {
    use tauri::Manager;
    let folder = app.path().data_dir().map_err(|error| error.to_string())?
        .join(r"Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar");
    tauri::async_runtime::spawn_blocking(move || {
        let entries = match std::fs::read_dir(folder) {
            Ok(entries) => entries,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(vec![]),
            Err(error) => return Err(error.to_string()),
        };
        let mut shortcuts: Vec<_> = entries.filter_map(Result::ok).map(|entry| entry.path())
            .filter(|path| path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("lnk")) && path.is_file())
            .collect();
        shortcuts.sort_by_key(|path| path.file_name().unwrap_or_default().to_string_lossy().to_lowercase());
        let mut known: HashSet<_> = existing_paths.iter().map(|path| identity(path)).collect();
        let mut pins = Vec::new();
        for shortcut in shortcuts {
            let Some(name) = shortcut.file_stem().and_then(|value| value.to_str()) else { continue };
            let Some(path) = shortcut.to_str() else { continue };
            let target = identity(path);
            let command = Path::new(&target).file_stem().and_then(|value| value.to_str());
            if !known.contains(&target) && !command.is_some_and(|value| known.contains(value) || known.contains(&format!("{value}.exe"))) {
                known.insert(target);
                pins.push(TaskbarPin { name: name.into(), path: path.into() });
            }
        }
        Ok(pins)
    }).await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn list_app_windows(window:WebviewWindow,paths:Vec<String>,current_monitor_only:Option<bool>)->Result<Vec<AppWindows>,String>{
 let monitor=if current_monitor_only.unwrap_or(false){
  let hwnd=window.hwnd().map_err(|error|error.to_string())?;
  Some(monitor_for(HWND(hwnd.0)))
 }else{None};
 tauri::async_runtime::spawn_blocking(move||{
  let windows:Vec<_>=snapshot().into_iter().filter(|app|monitor.map_or(true,|monitor|
   monitor_for(HWND(app.id as _))==monitor
  )).collect();
  let mut result:Vec<AppWindows>=paths.into_iter().map(|path|{let target=identity(&path);let matches=windows.iter().filter(|w|{
   matches_app(w,&target)
  }).cloned().collect();AppWindows{path,windows:matches,extra:false,name:String::new()}}).collect();
  let used:std::collections::HashSet<_>=result.iter().flat_map(|group|group.windows.iter().map(|w|w.id)).collect();
  let mut extra=std::collections::BTreeMap::<String,Vec<AppWindow>>::new();
  for window in windows.into_iter().filter(|w|!used.contains(&w.id)){
   let path=if window.app_id.is_empty(){window.process.clone()}else{format!("shell:AppsFolder\\{}",window.app_id)};
   extra.entry(path).or_default().push(window);
  }
  for(path,windows)in extra{let filename=windows[0].process.rsplit('\\').next().unwrap_or("").trim_end_matches(".exe");let name=match filename{"explorer"=>"エクスプローラー","msedge"=>"Microsoft Edge","chrome"=>"Google Chrome","notepad"=>"メモ帳","code"=>"Visual Studio Code",other=>other}.to_string();result.push(AppWindows{path,windows,extra:true,name});}
  result
 }).await.map_err(|_|"起動中のウィンドウを取得できません".into())
}
fn matches_app(window: &AppWindow, target: &str) -> bool {
 if let Some(app)=target.strip_prefix("aumid:"){
  window.app_id==app||window.process.contains(&format!("\\{}_",app.split('_').next().unwrap_or(app)))
 }else if target.contains(['\\','/']){
  window.process==target
 }else{
  let name=target.strip_suffix(".exe").unwrap_or(target);
  window.process.rsplit('\\').next().unwrap_or("")==format!("{name}.exe")
 }
}

#[tauri::command]
pub async fn close_app_windows(window: WebviewWindow, path: String) -> Result<(), String> {
 if !window.label().starts_with("dock-"){return Err("ドックから実行してください".into());}
 tauri::async_runtime::spawn_blocking(move || {
  let target=identity(&path);
  let mut failed=0;
  for app in collect_windows().into_iter().filter(|app| matches_app(app,&target)){
   if unsafe { PostMessageW(Some(HWND(app.id as _)),WM_CLOSE,WPARAM(0),LPARAM(0)) }.is_err(){
    failed+=1;
   }
  }
  if failed==0{Ok(())}else{Err(format!("{failed} 個のウィンドウに閉じる要求を送れませんでした"))}
 }).await.map_err(|error|error.to_string())?
}

#[tauri::command]
pub async fn activate_app_window(id:isize)->Result<(),String>{
    tauri::async_runtime::spawn_blocking(move || activate(id)).await.map_err(|error|error.to_string())?
}
pub fn activate(id:isize)->Result<(),String>{
 if !snapshot().iter().any(|w|w.id==id){return Err("ウィンドウは終了しています".into());}
 unsafe{let hwnd=HWND(id as _);if IsIconic(hwnd).as_bool(){let _=ShowWindow(hwnd,SW_RESTORE);}if !SetForegroundWindow(hwnd).as_bool(){return Err("ウィンドウを前面にできませんでした".into());}}Ok(())
}


