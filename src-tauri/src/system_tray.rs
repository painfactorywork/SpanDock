use std::{collections::HashMap, sync::{Arc, Mutex}};
use base64::Engine;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};
use systray_util::{StableId, Systray, SystrayIconAction};

#[derive(Clone, Serialize, PartialEq, Eq)]
pub struct Icon {
    id: String,
    preference_key: String,
    tooltip: String,
    image: String,
}

struct CachedIcon {
    hash: String,
    icon: Icon,
}

fn snapshot(tray: &Systray, cache: &mut HashMap<StableId, CachedIcon>) -> Vec<Icon> {
    let mut next = HashMap::with_capacity(cache.len());
    let mut current = Vec::with_capacity(cache.len());
    for icon in tray.iter_icons().filter(|icon| icon.is_visible) {
        let (Some(pixels), Some(hash)) = (&icon.icon_image, &icon.icon_image_hash) else { continue; };
        let old = cache.remove(&icon.stable_id);
        let mut entry = if let Some(old) = old.filter(|old| old.hash == *hash) {
            old
        } else {
            let small = image::imageops::thumbnail(pixels, 32, 32);
            let mut png = std::io::Cursor::new(Vec::new());
            if small.write_to(&mut png, image::ImageFormat::Png).is_err() { continue; }
            CachedIcon {
                hash: hash.clone(),
                icon: Icon {
                    id: icon.stable_id.to_string(),
                    preference_key: preference_key(icon),
                    tooltip: String::new(),
                    image: format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png.into_inner())),
                },
            }
        };
        entry.icon.tooltip.clone_from(&icon.tooltip);
        current.push(entry.icon.clone());
        next.insert(icon.stable_id.clone(), entry);
    }
    *cache = next;
    current.sort_unstable_by(|a, b| a.id.cmp(&b.id));
    current
}
fn preference_key(icon: &systray_util::SystrayIcon) -> String {
    use windows::Win32::{Foundation::HWND,UI::WindowsAndMessaging::GetWindowThreadProcessId};
    match &icon.stable_id {
        StableId::Guid(guid)=>format!("guid:{guid}"),
        StableId::HandleUid(handle,uid)=>{
            let mut pid=0;
            unsafe {
                GetWindowThreadProcessId(HWND(*handle as *mut std::ffi::c_void),Some(&mut pid));
                if let Some((path,aumid))=crate::app_windows::process_info(pid) {
                    return format!("app:{}:{uid}",if aumid.is_empty(){path}else{aumid});
                }
            }
            icon.stable_id.to_string()
        }
    }
}
type Action = (String, String, tokio::sync::oneshot::Sender<Result<(), String>>);
pub struct TrayService {
    icons: Arc<Mutex<Vec<Icon>>>,
    error: Arc<Mutex<Option<String>>>,
    actions: tokio::sync::mpsc::UnboundedSender<Action>,
}

pub fn start(app: &AppHandle) {
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<Action>();
    let icons = Arc::new(Mutex::new(Vec::new()));
    let error = Arc::new(Mutex::new(None));
    app.manage(TrayService { icons: icons.clone(), error: error.clone(), actions: tx });
    if std::env::args().any(|a| a == "--safe-mode") { return; }
    let app = app.clone();
    std::thread::spawn(move || {
        let runtime = match tokio::runtime::Builder::new_current_thread().enable_all().build() {
            Ok(runtime) => runtime,
            Err(_) => { *error.lock().unwrap() = Some("トレイの監視を開始できませんでした".into()); return; }
        };
        runtime.block_on(async move {
            let mut tray = match Systray::new() {
                Ok(tray) => tray,
                Err(_) => { *error.lock().unwrap() = Some("Windowsのタスクトレイに接続できませんでした".into()); return; }
            };
            let mut dirty = true;
            let mut cached_icons = HashMap::new();
            let mut updates = tokio::time::interval(std::time::Duration::from_millis(250));
            updates.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            loop {
                tokio::select! {
                    event = tray.events() => {
                        if event.is_none() { break; }
                        dirty = true;
                    }
                    _ = updates.tick() => {
                        if !dirty { continue; }
                        dirty = false;
                        let current = snapshot(&tray, &mut cached_icons);
                        let changed = {
                            let mut saved = icons.lock().unwrap();
                            if *saved == current { false } else { *saved = current.clone(); true }
                        };
                        if changed { let _ = app.emit("tray-icons", current); }
                    }
                    action = rx.recv() => {
                        let Some((id, action, reply)) = action else { break; };
                        let result = id.parse::<StableId>().map_err(|_| "アイコンが見つかりません".to_string())
                            .and_then(|id| {
                                let action = match action.as_str() {
                                    "left" => SystrayIconAction::LeftClick,
                                    "double" => SystrayIconAction::LeftDoubleClick,
                                    "right" => SystrayIconAction::RightClick,
                                    "middle" => SystrayIconAction::MiddleClick,
                                    _ => return Err("未対応の操作です".into()),
                                };
                                tray.send_action(&id, &action).map_err(|error| match error {
                                    systray_util::Error::IconNotFound =>
                                        "トレイアイコンが更新されました。一覧を開き直してください。".to_string(),
                                    systray_util::Error::InoperableIcon =>
                                        "このアイコンは通知を受け付けません。Win+B で Windows の通知領域を選んで操作してください。".to_string(),
                                    systray_util::Error::Windows(error) if error.code().0 as u32 == 0x80070005 =>
                                        "Windows がアプリへの通知を拒否しました。Win+B で Windows の通知領域を選んで操作してください。".to_string(),
                                    error => format!("アプリにトレイ操作を送信できませんでした（{error}）。Win+B で Windows の通知領域を選んで操作してください。"),
                                })
                            });
                        if result.is_err() { dirty = true; }
                        let _ = reply.send(result);
                    }
                }
            }
        });
    });
}

#[tauri::command]
pub fn set_tray_icon_visible(app:AppHandle,state:State<'_,TrayService>,key:String,visible:bool)->Result<(),String>{
    let live=state.icons.lock().map_err(|error|error.to_string())?.iter().any(|icon|icon.preference_key==key);
    if !live{return Err("通知アイコンが見つかりません".into());}
    let settings=app.state::<Mutex<crate::Settings>>();
    let snapshot={
        let mut settings=settings.lock().map_err(|error|error.to_string())?;
        let mut updated=settings.clone();
        updated.tray_visible_icons.retain(|item|item!=&key);
        if visible{updated.tray_visible_icons.push(key);}
        crate::save_settings(&app,&updated)?;
        *settings=updated.clone();
        updated
    };
    app.emit("settings",snapshot).map_err(|error|error.to_string())
}

#[tauri::command]
pub fn toggle_tray_center_pin(app:AppHandle,state:State<'_,TrayService>,key:String)->Result<(),String>{
    let live=state.icons.lock().map_err(|error|error.to_string())?.iter().any(|icon|icon.preference_key==key);
    if !live{return Err("通知アイコンが見つかりません".into());}
    let settings=app.state::<Mutex<crate::Settings>>();
    let updated={
        let mut settings=settings.lock().map_err(|error|error.to_string())?;
        let mut updated=settings.clone();
        if updated.center_pins.is_empty(){
            if let Some(widget)=updated.center_widget.take(){
                let control=updated.center_control.take();
                updated.center_pins.push(crate::CenterPin{widget,control});
            }
        }
        updated.center_widget=None;
        updated.center_control=None;
        let control=format!("tray:{key}");
        let existing=updated.center_pins.iter().position(|pin|pin.widget=="w-tray"&&pin.control.as_deref()==Some(control.as_str()));
        if let Some(index)=existing{
            updated.center_pins.remove(index);
        }else{
            updated.center_pins.retain(|pin|pin.widget!="w-tray"||pin.control.is_some());
            updated.center_pins.push(crate::CenterPin{widget:"w-tray".into(),control:Some(control)});
        }
        crate::save_settings(&app,&updated)?;
        *settings=updated.clone();
        updated
    };
    app.emit("settings",updated).map_err(|error|error.to_string())
}

#[tauri::command]
pub fn get_tray_icons(state: State<'_, TrayService>) -> Result<Vec<Icon>, String> {
    if let Some(error) = state.error.lock().unwrap().clone() { return Err(error); }
    Ok(state.icons.lock().unwrap().clone())
}

#[tauri::command]
pub async fn tray_action(state: State<'_, TrayService>, id: String, action: String) -> Result<(), String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    state.actions.send((id, action, tx)).map_err(|_| "トレイに接続できません".to_string())?;
    tokio::time::timeout(std::time::Duration::from_secs(3), rx).await
        .map_err(|_| "トレイの応答がありません".to_string())?
        .map_err(|_| "トレイに接続できません".to_string())?
}
