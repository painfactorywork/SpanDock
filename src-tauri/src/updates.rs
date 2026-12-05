use std::time::Duration;
use tauri::WebviewWindow;
use tauri_plugin_updater::UpdaterExt;
#[tauri::command]
pub async fn release_update(window: WebviewWindow, install: bool) -> Result<Option<String>, String> {
    if window.label() != "settings" && !window.label().starts_with("dock-") {
        return Err("ドックまたは設定から操作してください".into());
    }
    static BUSY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    use std::sync::atomic::Ordering;
    if BUSY.swap(true, Ordering::AcqRel) {return Err("更新を確認中です".into());}
    struct Guard;
    impl Drop for Guard {fn drop(&mut self){ BUSY.store(false,Ordering::Release); }}
    let _guard=Guard;
    let endpoint = "https://github.com/painfactorywork/SpanDock/releases/latest/download/latest.json";
    let builder=window.updater_builder().endpoints(vec![endpoint.parse().map_err(|_|"配布先が無効です")?]).map_err(|e|e.to_string())?;
    let updater=builder.timeout(Duration::from_secs(120)).build().map_err(|e|e.to_string())?;
    let Some(update)=updater.check().await.map_err(|e|e.to_string())? else {return Ok(None)};
    if install {
        let bytes=update.download(|_,_|{},||{}).await.map_err(|e|e.to_string())?;
        update.install(bytes).map_err(|e|e.to_string())?;
    }
    Ok(Some(update.version))
}
