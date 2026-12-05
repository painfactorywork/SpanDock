use std::sync::{Mutex,OnceLock,atomic::{AtomicU64,Ordering}};
use serde::Serialize;
use tauri::{Manager,WebviewWindow,WebviewWindowBuilder,WebviewUrl};
#[derive(Clone,Serialize)]
pub struct PromptData{id:u64,message:String,initial:String,notice:bool}
struct Pending{data:PromptData,reply:tokio::sync::oneshot::Sender<Option<String>>}
static PENDING:OnceLock<Mutex<Option<Pending>>>=OnceLock::new();
fn pending()->&'static Mutex<Option<Pending>>{PENDING.get_or_init(||Mutex::new(None))}
pub fn cancel(){if let Ok(mut pending)=pending().lock(){if let Some(request)=pending.take(){let _=request.reply.send(None);}}}
#[tauri::command]
pub fn get_prompt_data()->Result<PromptData,String>{pending().lock().map_err(|e|e.to_string())?.as_ref().map(|p|p.data.clone()).ok_or_else(||"入力待ちはありません".into())}
#[tauri::command]
pub fn submit_prompt(window:WebviewWindow,id:u64,value:Option<String>)->Result<(),String>{
    if window.label()!="prompt"{return Err("入力画面から送信してください".into());}
    let mut request=pending().lock().map_err(|e|e.to_string())?;
    if request.as_ref().map(|p|p.data.id)!=Some(id){return Err("入力画面が更新されました".into());}
    if let Some(request)=request.take(){let _=request.reply.send(value);}let _=window.hide();Ok(())
}
#[tauri::command]
pub async fn open_prompt(window:WebviewWindow,message:String,initial:Option<String>,notice:Option<bool>)->Result<Option<String>,String>{
    if message.len()>10000||initial.as_ref().is_some_and(|s|s.len()>100000){return Err("入力内容が長すぎます".into());}
    static ID:AtomicU64=AtomicU64::new(0);let id=ID.fetch_add(1,Ordering::Relaxed)+1;
    let (send,receive)=tokio::sync::oneshot::channel();
    let notice=notice.unwrap_or(false);
    {let mut pending=pending().lock().map_err(|e|e.to_string())?;if pending.is_some(){return Err("先に開いている入力画面を完了してください".into());}*pending=Some(Pending{data:PromptData{id,message,initial:initial.unwrap_or_default(),notice},reply:send});}
    let app=window.app_handle();
    let prompt=if let Some(prompt)=app.get_webview_window("prompt"){prompt}else{
        if let Err(error)=crate::widget_popup::begin_panel_load("prompt"){cancel();return Err(error);}
        match WebviewWindowBuilder::new(app,"prompt",WebviewUrl::App("prompt.html".into()))
            .title("SpanDock").inner_size(480.0,280.0).decorations(false)
            .background_color(tauri::window::Color(32,35,43,255))
            .always_on_top(true).skip_taskbar(true).visible(false).focused(false)
            .on_page_load(crate::widget_popup::local_panel_loaded)
            .build(){Ok(prompt)=>prompt,Err(e)=>{cancel();return Err(e.to_string());}}
    };
    let anchor=window.inner_size().ok().zip(window.scale_factor().ok()).map(|(size,scale)|
        (size.width as f64/scale/2.0,size.height as f64/scale/2.0));
    if let Err(error)=crate::widget_popup::place(&window,&prompt,anchor,480.0,if notice{196.0}else{280.0}){
        cancel();
        return Err(error);
    }
    if let Err(error)=crate::widget_popup::reveal_local_panel(&prompt,Some(("prompt-updated",id.into())),true){
        cancel();return Err(error);
    }
    let result=receive.await.unwrap_or(None);let _=prompt.hide();let _=window.set_focus();Ok(result)
}
