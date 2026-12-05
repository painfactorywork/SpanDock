#[derive(Clone,Serialize)]
pub struct MediaSnapshot {
    title: String,
    artist: String,
    playing: bool,
    source: String,
    position: f64,
    duration: f64,
    lyrics: String,
    lyrics_open: bool,
    has_video: bool,
    thumbnail: Option<String>,
    controls: MediaControls,
}
#[derive(Clone,Default,Serialize,serde::Deserialize)]
struct MediaControls { previous: bool, toggle: bool, stop: bool, next: bool }
#[derive(serde::Deserialize)]
struct WebMusicReport {
    title: String, artist: String, playing: bool, position: f64, duration: f64,
    #[serde(default)] lyrics: String, #[serde(default)] lyrics_open: bool, #[serde(default)] has_video: bool, artwork: String, controls: MediaControls,
}

type WebMusic = std::collections::HashMap<String,(Instant,MediaSnapshot)>;
static WEB_MUSIC: OnceLock<Mutex<WebMusic>> = OnceLock::new();

use crate::widget_popup::web_music_provider;

pub(crate) fn record_web_music(window: &tauri::WebviewWindow, title: &str) {
    let Some(payload)=title.strip_prefix("DualDockMusic:") else{return};
    if payload.len()>4096{return;}
    let Some(provider)=window.url().ok().as_ref().and_then(web_music_provider) else{return};
    if window.label()!=format!("music-mini-{provider}"){return;}
    let Ok(report)=serde_json::from_str::<WebMusicReport>(payload) else{return};
    if report.title.is_empty()||report.title.len()>880||report.artist.len()>880
        ||!report.position.is_finite()||!report.duration.is_finite(){return;}
    let thumbnail=reqwest::Url::parse(&report.artwork).ok().filter(|url|{
        url.scheme()=="https"&&url.username().is_empty()&&url.password().is_none()
            &&url.host_str().is_some_and(|host|match provider {
                "youtube-music"=>matches!(host,"i.ytimg.com"|"lh3.googleusercontent.com"|"yt3.googleusercontent.com"),
                "spotify"=>host=="i.scdn.co",
                "apple-music"=>host.ends_with(".mzstatic.com"),
                "amazon-music"=>host=="m.media-amazon.com",
                _=>false,
            })
    }).map(|url|url.to_string());
    let snapshot=MediaSnapshot{title:report.title,artist:report.artist,playing:report.playing,
        source:format!("web:{provider}"),position:report.position.max(0.0),duration:report.duration.max(0.0),
        has_video:report.has_video,lyrics_open:report.lyrics_open,lyrics:report.lyrics.chars().take(300).collect(),thumbnail,controls:report.controls};
    if let Ok(mut reports)=WEB_MUSIC.get_or_init(||Mutex::new(WebMusic::new())).lock(){
        let changed = provider == "spotify" && reports.get(provider).is_none_or(|(_, old)|
            old.title != snapshot.title || old.artist != snapshot.artist || old.lyrics != snapshot.lyrics || old.lyrics_open != snapshot.lyrics_open);
        reports.insert(provider.into(),(Instant::now(),snapshot));
        drop(reports);
        if changed {
            use tauri::Emitter;
            let _ = window.emit_to("music-player-spotify", "spotify-line-changed", ());
        }
    }
}

fn web_music_window(app: &tauri::AppHandle, provider: &str) -> Option<tauri::WebviewWindow> {
    use tauri::Manager;
    let window=app.get_webview_window(&format!("music-mini-{provider}"))?;
    if window.url().ok().as_ref().and_then(web_music_provider)==Some(provider) {Some(window)} else {None}
}

fn web_music_snapshot(app: &tauri::AppHandle,provider: &str) -> Option<MediaSnapshot> {
    web_music_window(app,provider)?;
    let reports=WEB_MUSIC.get()?.lock().ok()?;
    let (observed,snapshot)=reports.get(provider)?;
    (observed.elapsed()<Duration::from_secs(8)).then(||snapshot.clone())
}

fn control_web_music(app:&tauri::AppHandle, provider:&str, action:&str)->Result<(),String>{
        if !matches!(action,"toggle"|"previous"|"next"|"stop"){return Err("無効な再生操作です".into());}
        let window=web_music_window(app,provider).ok_or("ミニブラウザーの再生画面が見つかりません")?;
        let action=serde_json::to_string(&action).map_err(|error|error.to_string())?;
        window.eval(format!("window.dispatchEvent(new CustomEvent('dualdock-music-action',{{detail:{action}}}))")).map_err(|error|error.to_string())
}
