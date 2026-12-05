use serde::Serialize;
use std::{sync::{Mutex, OnceLock}, time::{Duration, Instant}};

include!("../web_music_shared.rs");

#[tauri::command]
pub async fn get_media_snapshot(app:tauri::AppHandle, provider:Option<String>)->Option<MediaSnapshot>{
    if let Some(name)=provider{return web_music_snapshot(&app,&name);}
    ["spotify","youtube-music","apple-music","amazon-music"].into_iter()
        .filter_map(|name|web_music_snapshot(&app,name)).find(|snapshot|snapshot.playing)
}

#[tauri::command]
pub async fn media_control(app:tauri::AppHandle, action:String, provider:Option<String>, source:Option<String>)->Result<(),String>{
    let name=source.as_deref().and_then(|s|s.strip_prefix("web:")).ok_or("Webプレーヤーを開いてください")?;
    if provider.as_deref().is_some_and(|p|p!=name){return Err("再生元が変わりました".into());}
    control_web_music(&app,name,&action)
}
