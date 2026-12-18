use std::{io::{Read, Write},os::unix::net::UnixStream,time::Duration,sync::atomic::{AtomicU64, Ordering}};
use tauri::{Manager,Emitter,WebviewWindow};
use serde_json::{json,Value};

/// Private per-user socket. No HTTP listener or shared secret in frontend assets.
#[tauri::command]
pub async fn mac_panel(window:WebviewWindow, provider:String, action:String, target:Option<String>)->Result<Value,String>{
    if !window.label().starts_with("dock-") {return Err("Dock only".into())}
    if !matches!(provider.as_str(),"all"|"youtube-music"|"spotify"|"apple-music"|"amazon-music")
        || !matches!(action.as_str(),"read"|"next"|"previous"|"toggle"|"preview"|"hide") {return Err("Unsupported action".into())}
    let path=window.app_handle().path().app_data_dir().map_err(|e|e.to_string())?.join("Chromium/panel.sock");
    let msg=json!({"provider":provider,"action":action,"target":target}).to_string();
    if msg.len()>8192{return Err("Path too long".into())}
    tauri::async_runtime::spawn_blocking(move||->Result<Value,String>{
        let mut stream=UnixStream::connect(path).map_err(|_|"offline".to_string())?;
        let limit=Some(Duration::from_millis(1200));
        stream.set_read_timeout(limit).map_err(|e|e.to_string())?;
        stream.set_write_timeout(limit).map_err(|e|e.to_string())?;
        writeln!(stream,"{}",msg).map_err(|e|e.to_string())?;
        let mut reply=String::new();
        stream.take(512*1024).read_to_string(&mut reply).map_err(|e|e.to_string())?;
        serde_json::from_str(&reply).map_err(|e|e.to_string())
    }).await.map_err(|e|e.to_string())?
}

static SEARCH:AtomicU64=AtomicU64::new(0);
#[tauri::command]
pub async fn cancel_pc_search(window:WebviewWindow){
    if window.label()=="launcher-search"{ SEARCH.fetch_add(1,Ordering::SeqCst); }
}
#[tauri::command]
pub async fn search_pc_files(window:WebviewWindow,query:String,request:u64)->Result<(),String>{
    use std::io::{BufRead,BufReader};
    use std::process::{Command,Stdio};
    if window.label()!="launcher-search" || !(2..=512).contains(&query.chars().count()) || query.starts_with('-'){
        return Err("検索語を確認してください".into())
    }
    let generation=SEARCH.fetch_add(1,Ordering::SeqCst)+1;
    let rows=tauri::async_runtime::spawn_blocking(move||->Result<Vec<Value>,String>{
        let mut child=Command::new("/usr/bin/mdfind").args(["-0","-name",&query]).stdout(Stdio::piped()).spawn().map_err(|e|e.to_string())?;
        let mut items=Vec::new();
        if let Some(out)=child.stdout.take(){
            for bytes in BufReader::new(out).split(0).flatten(){
                if generation!=SEARCH.load(Ordering::SeqCst){break}
                let path=String::from_utf8_lossy(&bytes);
                if !path.starts_with('/'){continue}
                let name=path.rsplit('/').next().unwrap_or("");
                items.push(json!({"name":name,"path":path.as_ref()}));
                if items.len()==40{break}
            }
        }
        let _=child.kill();let _=child.wait();
        Ok(items)
    }).await.map_err(|e|e.to_string())??;
    if generation==SEARCH.load(Ordering::SeqCst){
        window.emit("pc-file-search",json!({"request":request,"matches":rows,"done":true,"limit_reached":rows.len()==40})).map_err(|e|e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn save_settings_export(window:WebviewWindow,payload:Value)->Result<Option<String>,String>{
    use std::os::unix::fs::OpenOptionsExt;
    if window.label()!="settings"||payload["format"]!="dualdock-settings"||payload["version"]!=1{return Err("Invalid settings".into())}
    let data=serde_json::to_vec_pretty(&payload).map_err(|e|e.to_string())?;
    if data.len()>1024*1024{return Err("1 MB以内にしてください".into())}
    let dir=window.app_handle().path().download_dir().map_err(|e|e.to_string())?;
    let stamp=std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis();
    let file=dir.join(format!("SpanDock-settings-{stamp}.json"));
    let mut out=std::fs::OpenOptions::new().create_new(true).write(true).mode(0o600).open(&file).map_err(|e|e.to_string())?;
    out.write_all(&data).map_err(|e|e.to_string())?;
    Ok(Some(file.to_string_lossy().into_owned()))
}
