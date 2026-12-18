use std::time::Duration;
use tauri::WebviewWindow;
use tauri_plugin_updater::UpdaterExt;
// GitHub's "latest" alias still serves the legacy updater key.
#[cfg(windows)]
async fn windows_endpoint() -> Result<String,String> {
    let response = reqwest::Client::builder().user_agent("SpanDock updater")
        .timeout(Duration::from_secs(25)).build().map_err(|e|e.to_string())?
        .get("https://api.github.com/repos/painfactorywork/SpanDock/releases?per_page=50")
        .send().await.and_then(|r|r.error_for_status()).map_err(|e|format!("GitHub: {e}"))?;
    let bytes=response.bytes().await.map_err(|e|e.to_string())?;
    let releases: Vec<serde_json::Value> = serde_json::from_slice(&bytes).map_err(|e|e.to_string())?;
    let latest=releases.iter().filter_map(|r| {
        if r["draft"]!=false || r["prerelease"]!=false {return None}
        let v=r["tag_name"].as_str()?.strip_prefix('v')?;
        let parts: Vec<u32>=v.split('.').map(str::parse).collect::<Result<_,_>>().ok()?;
        let version: [u32;3]=parts.try_into().ok()?;
        if version<[0,30,4] {return None}
        let installer=format!("SpanDock_{v}_x64-setup.exe");
        let assets=r["assets"].as_array()?;
        if !["latest.json",&installer,&format!("{installer}.sig")].iter().all(|name|
            assets.iter().any(|a|a["name"].as_str()==Some(*name) && a["state"]=="uploaded")) {return None}
        Some((version,v))
    }).max().ok_or("署名付きのWindows配布版が見つかりません")?;
    Ok(format!("https://github.com/painfactorywork/SpanDock/releases/download/v{}/latest.json",latest.1))
}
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
    #[cfg(windows)]
    let endpoint=windows_endpoint().await?;
    #[cfg(not(windows))]
    let endpoint = "https://github.com/painfactorywork/SpanDock/releases/latest/download/latest.json";
    let builder=window.updater_builder().endpoints(vec![endpoint.parse().map_err(|_|"配布先が無効です")?]).map_err(|e|e.to_string())?;
    let updater=builder.timeout(Duration::from_secs(1200)).build().map_err(|e|e.to_string())?;
    let Some(update)=updater.check().await.map_err(|e|e.to_string())? else {return Ok(None)};
    if install {
        let bytes=update.download(|_,_|{},||{}).await.map_err(|e|e.to_string())?;
        update.install(bytes).map_err(|e|e.to_string())?;
    }
    Ok(Some(update.version))
}
