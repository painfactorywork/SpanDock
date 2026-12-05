use serde::Serialize;
use std::{sync::{Arc,Mutex,OnceLock},time::{Duration,Instant},io::Read};
use windows::{core::{Interface,HSTRING},Foundation::IPropertyValue,Win32::System::WinRT::{RoInitialize,RoUninitialize,RO_INIT_MULTITHREADED}};
struct Apartment(bool);
impl Apartment {fn new()->Self{Self(unsafe{RoInitialize(RO_INIT_MULTITHREADED)}.is_ok())}}
impl Drop for Apartment {fn drop(&mut self){if self.0{unsafe{RoUninitialize()}}}}
async fn run<T:Send+'static>(job:impl FnOnce()->Result<T,String>+Send+'static)->Result<T,String>{
    static GATE:OnceLock<Arc<tokio::sync::Semaphore>>=OnceLock::new();
    let permit=GATE.get_or_init(||Arc::new(tokio::sync::Semaphore::new(4))).clone().try_acquire_owned().map_err(|_|"取得処理中です".to_string())?;
    let task=tauri::async_runtime::spawn_blocking(move||{let _permit=permit;let _apartment=Apartment::new();job()});
    tokio::time::timeout(Duration::from_secs(6),task).await.map_err(|_|"取得がタイムアウトしました".to_string())?.map_err(|e|e.to_string())?
}
#[derive(Clone,Serialize)]
pub struct ProcessRow {name:String,pid:u32,cpu:f32,memory:u64}
#[derive(Clone,Serialize)]
pub struct ProcessSnapshot {cpu:Vec<ProcessRow>,ram:Vec<ProcessRow>}
#[tauri::command]
pub async fn get_top_processes()->Result<ProcessSnapshot,String>{run(||{
    static SAMPLER:OnceLock<Mutex<(sysinfo::System,Instant,bool)>>=OnceLock::new();
    let mut sampler=SAMPLER.get_or_init(||Mutex::new((sysinfo::System::new_all(),Instant::now()-Duration::from_secs(10),false))).lock().map_err(|e|e.to_string())?;
    if sampler.1.elapsed()>=Duration::from_secs(2){
        sampler.0.refresh_processes_specifics(sysinfo::ProcessesToUpdate::All,true,sysinfo::ProcessRefreshKind::new().with_cpu().with_memory());
        sampler.1=Instant::now();
        if !sampler.2 {std::thread::sleep(Duration::from_millis(250));sampler.0.refresh_processes_specifics(sysinfo::ProcessesToUpdate::All,true,sysinfo::ProcessRefreshKind::new().with_cpu().with_memory());sampler.2=true;}
    }
    let cores=sampler.0.cpus().len().max(1)as f32;
    let mut cpu:Vec<_>=sampler.0.processes().iter().map(|(pid,p)|ProcessRow{name:p.name().to_string_lossy().into_owned(),pid:pid.as_u32(),cpu:(p.cpu_usage()/cores).clamp(0.0,100.0),memory:p.memory()}).collect();
    let mut ram=cpu.clone();cpu.sort_by(|a,b|b.cpu.total_cmp(&a.cpu));ram.sort_by_key(|p|std::cmp::Reverse(p.memory));cpu.truncate(5);ram.truncate(5);Ok(ProcessSnapshot{cpu,ram})
}).await}
fn audio_device(microphone:bool)->windows::core::Result<windows::Win32::Media::Audio::IMMDevice>{
    use windows::Win32::{Media::Audio::{IMMDeviceEnumerator,MMDeviceEnumerator,eCapture,eRender,eConsole},System::Com::{CoCreateInstance,CLSCTX_ALL}};
    let enumerator:IMMDeviceEnumerator=unsafe{CoCreateInstance(&MMDeviceEnumerator,None,CLSCTX_ALL)}?;
    unsafe{enumerator.GetDefaultAudioEndpoint(if microphone{eCapture}else{eRender},eConsole)}
}
fn endpoint(microphone:bool)->windows::core::Result<windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume>{
    unsafe{audio_device(microphone)?.Activate(windows::Win32::System::Com::CLSCTX_ALL,None)}
}
#[derive(Serialize)]
pub struct AudioSnapshot {volume:Option<u8>,muted:Option<bool>,microphone_volume:Option<u8>,microphone_muted:Option<bool>}
#[tauri::command]
pub async fn get_audio_snapshot()->Result<AudioSnapshot,String>{run(||{
    let output=endpoint(false).ok();let mic=endpoint(true).ok();
    let volume=|v:&windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume|unsafe{v.GetMasterVolumeLevelScalar()}.ok().map(|n|(n.clamp(0.0,1.0)*100.0).round()as u8);
    let mute=|v:&windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume|unsafe{v.GetMute()}.ok().map(|n|n.as_bool());
    Ok(AudioSnapshot{volume:output.as_ref().and_then(volume),muted:output.as_ref().and_then(mute),microphone_volume:mic.as_ref().and_then(volume),microphone_muted:mic.as_ref().and_then(mute)})
}).await}
#[tauri::command]
pub async fn audio_control(microphone:bool,action:String)->Result<(),String>{run(move||{
    let _change=AUDIO_CHANGE.lock().map_err(|error|error.to_string())?;
    let endpoint=endpoint(microphone).map_err(|e|e.to_string())?;
    unsafe{match action.as_str(){
        "mute"=>endpoint.SetMute(!endpoint.GetMute().map_err(|e|e.to_string())?.as_bool(),std::ptr::null()).map_err(|e|e.to_string())?,
        "up"|"down"=>{let old=endpoint.GetMasterVolumeLevelScalar().map_err(|e|e.to_string())?;endpoint.SetMasterVolumeLevelScalar(volume_after_steps(old,if action=="up"{1}else{-1}),std::ptr::null()).map_err(|e|e.to_string())?;},
        _=>return Err("無効な音量操作です".into())
    }}Ok(())
}).await}
static AUDIO_CHANGE:Mutex<()>=Mutex::new(());

use windows::Win32::{
    Media::Audio::{AudioSessionStateExpired, IAudioSessionControl, IAudioSessionControl2,
        IAudioSessionManager2, IMMDevice, ISimpleAudioVolume},
    System::Com::{CoTaskMemFree, CLSCTX_ALL},
};

#[derive(Serialize)]
pub struct AudioStream { id:String, name:String, volume:u8, muted:bool }

#[derive(Serialize)]
pub struct AudioMixer { volume:Option<u8>, muted:bool, streams:Vec<AudioStream> }

fn session_controls(device:&IMMDevice)->windows::core::Result<Vec<IAudioSessionControl>> {
    unsafe {
        let manager:IAudioSessionManager2=device.Activate(CLSCTX_ALL,None)?;
        let sessions=manager.GetSessionEnumerator()?;
        let count=sessions.GetCount()?;
        Ok((0..count).filter_map(|index|sessions.GetSession(index).ok()).collect())
    }
}

fn audio_text(value:windows::core::PWSTR)->String {
    if value.is_null() {return String::new();}
    let text=unsafe{value.to_string()}.unwrap_or_default();
    unsafe{CoTaskMemFree(Some(value.0.cast()));}
    text
}

fn audio_stream_name(session:&IAudioSessionControl2)->String {
    if unsafe{session.IsSystemSoundsSession()}.0==0 {return "システム通知音".into();}
    let name=unsafe{session.GetDisplayName()}.ok().map(audio_text).unwrap_or_default();
    if !name.trim().is_empty()&&!name.starts_with('@') {return name;}
    let pid=unsafe{session.GetProcessId()}.unwrap_or_default();
    let path=unsafe{crate::app_windows::process_info(pid)}.map(|(path,_)|path).unwrap_or_default();
    let executable=std::path::Path::new(&path).file_stem().and_then(|name|name.to_str()).unwrap_or_default();
    match executable {
        "spotify"=>"Spotify".into(),
        "applemusic"=>"Apple Music".into(),
        "msedge"=>"Microsoft Edge".into(),
        "chrome"=>"Google Chrome".into(),
        "firefox"=>"Firefox".into(),
        "msedgewebview2"=>"WebView2".into(),
        ""=>format!("アプリ ({pid})"),
        _=>executable.into(),
    }
}

fn audio_percent(value:f32)->u8 {(value.clamp(0.0,1.0)*100.0).round() as u8}

#[tauri::command]
pub async fn get_audio_mixer()->Result<AudioMixer,String> {
    run(||{
        let Ok(device)=audio_device(false) else {
            return Ok(AudioMixer{volume:None,muted:false,streams:Vec::new()});
        };
        let master:Option<windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume>=unsafe{device.Activate(CLSCTX_ALL,None)}.ok();
        let volume=master.as_ref().and_then(|v|unsafe{v.GetMasterVolumeLevelScalar()}.ok()).map(audio_percent);
        let muted=master.as_ref().and_then(|v|unsafe{v.GetMute()}.ok()).is_some_and(|mute|mute.as_bool());
        let mut streams:Vec<_>=session_controls(&device).map_err(|error|error.to_string())?.into_iter().filter_map(|control|unsafe{
            if control.GetState().ok()?==AudioSessionStateExpired {return None;}
            let session=control.cast::<IAudioSessionControl2>().ok()?;
            let volume=control.cast::<ISimpleAudioVolume>().ok()?;
            let id=audio_text(session.GetSessionInstanceIdentifier().ok()?);
            if id.is_empty() {return None;}
            Some(AudioStream{id,name:audio_stream_name(&session),
                volume:audio_percent(volume.GetMasterVolume().ok()?),muted:volume.GetMute().ok()?.as_bool()})
        }).collect();
        streams.sort_by(|a,b|a.name.to_lowercase().cmp(&b.name.to_lowercase()).then(a.id.cmp(&b.id)));
        streams.dedup_by(|a,b|a.id==b.id);
        Ok(AudioMixer{volume,muted,streams})
    }).await
}

#[tauri::command]
pub async fn set_stream_volume(id:String,level:Option<u8>,muted:Option<bool>)->Result<(),String> {
    if level.is_some_and(|level|level>100)||(level.is_none()&&muted.is_none()) {
        return Err("音量は0〜100で指定してください".into());
    }
    run(move||{
        let _change=AUDIO_CHANGE.lock().map_err(|error|error.to_string())?;
        let device=audio_device(false).map_err(|error|error.to_string())?;
        let control=session_controls(&device).map_err(|error|error.to_string())?.into_iter().find(|control|unsafe{
            control.cast::<IAudioSessionControl2>().ok().and_then(|session|session.GetSessionInstanceIdentifier().ok())
                .is_some_and(|value|audio_text(value)==id)
        }).ok_or("このアプリの出力は終了しました")?;
        let volume=control.cast::<ISimpleAudioVolume>().map_err(|error|error.to_string())?;
        unsafe {
            if let Some(level)=level {volume.SetMasterVolume(f32::from(level)/100.0,std::ptr::null()).map_err(|e|e.to_string())?;}
            if let Some(mute)=muted {volume.SetMute(mute,std::ptr::null()).map_err(|e|e.to_string())?;}
        }
        Ok(())
    }).await
}

#[tauri::command]
pub async fn set_output_volume(level: u8) -> Result<(), String> {
    if level > 100 { return Err("音量は0〜100で指定してください".into()); }
    run(move || {
        let _change=AUDIO_CHANGE.lock().map_err(|error|error.to_string())?;
        let output=endpoint(false).map_err(|error|error.to_string())?;
        unsafe { output.SetMasterVolumeLevelScalar(f32::from(level)/100.0,std::ptr::null()) }
            .map_err(|error|error.to_string())
    }).await
}

fn volume_after_steps(current: f32, steps: i8) -> f32 {
    ((current * 100.0).round() + f32::from(steps)).clamp(0.0, 100.0) / 100.0
}

#[tauri::command]
pub async fn adjust_audio_volume(microphone: bool, steps: i8) -> Result<u8, String> {
    if steps == 0 || !(-20..=20).contains(&steps) { return Err("音量の変更幅が無効です".into()); }
    run(move || {
        let _change=AUDIO_CHANGE.lock().map_err(|error|error.to_string())?;
        let endpoint=endpoint(microphone).map_err(|error|error.to_string())?;
        unsafe {
            let current=endpoint.GetMasterVolumeLevelScalar().map_err(|error|error.to_string())?;
            let volume=volume_after_steps(current, steps);
            endpoint.SetMasterVolumeLevelScalar(volume,std::ptr::null()).map_err(|error|error.to_string())?;
            Ok((volume*100.0).round() as u8)
        }
    }).await
}

use windows::Devices::Radios::{Radio,RadioAccessStatus,RadioKind,RadioState};

fn radios() -> Result<Vec<Radio>, String> {
    Radio::GetRadiosAsync().and_then(|request|request.join())
        .map(|radios|radios.into_iter().collect())
        .map_err(|error|error.to_string())
}

#[derive(Serialize)]
pub struct RadioSnapshot { wifi:Option<bool>, bluetooth:Option<bool> }

#[tauri::command]
pub async fn get_radio_snapshot() -> Result<RadioSnapshot,String> {
    run(||{
        let radios=radios()?;
        let enabled=|kind|radios.iter().filter(|radio|radio.Kind().ok()==Some(kind))
            .filter_map(|radio|match radio.State().ok()?{
                RadioState::On=>Some(true),RadioState::Off=>Some(false),_=>None,
            }).max();
        Ok(RadioSnapshot{wifi:enabled(RadioKind::WiFi),bluetooth:enabled(RadioKind::Bluetooth)})
    }).await
}

#[tauri::command]
pub async fn set_radio_enabled(app:tauri::AppHandle, kind:String, enabled:bool) -> Result<(),String> {
    let kind=match kind.as_str(){
        "wifi"=>RadioKind::WiFi,"bluetooth"=>RadioKind::Bluetooth,_=>return Err("無効な無線の種類です".into()),
    };
    let (tx,rx)=tokio::sync::oneshot::channel();
    app.run_on_main_thread(move||{let _=tx.send(Radio::RequestAccessAsync().map_err(|error|error.to_string()));})
        .map_err(|error|error.to_string())?;
    let permission=rx.await.map_err(|error|error.to_string())??;
    run(move||{
        if permission.join().map_err(|error|error.to_string())?!=RadioAccessStatus::Allowed {
            return Err("Windowsが無線の操作を許可していません".into());
        }
        let mut found=false;
        let mut failed=false;
        let desired=if enabled{RadioState::On}else{RadioState::Off};
        for radio in radios()? {
            if radio.Kind().ok()!=Some(kind){continue;}
            let state=radio.State().ok();
            if !matches!(state,Some(RadioState::On|RadioState::Off)){continue;}
            found=true;
            if state!=Some(desired) {
                failed|=radio.SetStateAsync(desired).and_then(|request|request.join()).ok()!=Some(RadioAccessStatus::Allowed);
            }
        }
        if !found{return Err("操作できる無線アダプターが見つかりません".into());}
        if failed{return Err("無線アダプターの切り替えが完了しませんでした".into());}
        Ok(())
    }).await
}
include!("web_music_shared.rs");
use windows::Media::Control::{
    GlobalSystemMediaTransportControlsSession as MediaSession,
    GlobalSystemMediaTransportControlsSessionManager as MediaManager,
    GlobalSystemMediaTransportControlsSessionMediaProperties as MediaProperties,
    GlobalSystemMediaTransportControlsSessionPlaybackStatus as MediaStatus,
};

fn media_is_playing(session: &MediaSession) -> bool {
    session.GetPlaybackInfo().and_then(|info| info.PlaybackStatus()).ok() == Some(MediaStatus::Playing)
}

fn select_media_session(provider: Option<&str>, expected_source: Option<&str>) -> Result<Option<MediaSession>, String> {
    let manager = MediaManager::RequestAsync().and_then(|request| request.join()).map_err(|error| error.to_string())?;
    let current = manager.GetCurrentSession().ok();
    let Some(provider) = provider else {
        let Some(source) = expected_source else { return Ok(current) };
        let matches_source = |session: &MediaSession| session.SourceAppUserModelId()
            .is_ok_and(|id| id.to_string_lossy() == source);
        if current.as_ref().is_some_and(matches_source) { return Ok(current); }
        return Ok(manager.GetSessions().map_err(|error| error.to_string())?
            .into_iter().find(matches_source));
    };
    let identifiers: &[&str] = match provider {
        // Chromium's YouTube Music PWA app ID.
        "youtube-music" => &["cinhimbnkkaeohfgghhklpknlkffjgod", "youtubemusic", "youtube music", "ytmusic"],
        "spotify" => &["spotify"],
        "apple-music" => &["applemusic", "apple music"],
        "amazon-music" => &["amazonmusic", "amazon music"],
        _ => return Err("無効な音楽サービスです".into()),
    };
    let matches_provider = |session: &MediaSession| {
        session.SourceAppUserModelId().is_ok_and(|id| {
            let source = id.to_string_lossy();
            if expected_source.is_some_and(|expected| expected != source) { return false; }
            let source = source.to_ascii_lowercase();
            identifiers.iter().any(|identifier| source.contains(identifier))
        })
    };
    if current.as_ref().is_some_and(|s| matches_provider(s) && (provider != "spotify" || media_is_playing(s) || expected_source.is_some())) {
        return Ok(current);
    }
    let sessions = manager.GetSessions().map_err(|error| error.to_string())?;
    let mut paused = None;
    for session in sessions.into_iter().filter(matches_provider) {
        if media_is_playing(&session) {
            return Ok(Some(session));
        }
        if paused.is_none() {
            paused = Some(session);
        }
    }
    Ok(paused)
}

fn media_thumbnail(properties: &MediaProperties) -> Option<String> {
    use base64::Engine;
    use windows::Storage::Streams::DataReader;
    let stream = properties.Thumbnail().ok()?.OpenReadAsync().ok()?.join().ok()?;
    let size = stream.Size().ok()?;
    if size == 0 || size > 512 * 1024 { return None; }
    let input = stream.GetInputStreamAt(0).ok()?;
    let reader = DataReader::CreateDataReader(&input).ok()?;
    if u64::from(reader.LoadAsync(size as u32).ok()?.join().ok()?) != size { return None; }
    let mut bytes = vec![0; size as usize];
    reader.ReadBytes(&mut bytes).ok()?;
    let mime = match image::guess_format(&bytes).ok()? {
        image::ImageFormat::Jpeg => "image/jpeg",
        image::ImageFormat::Png => "image/png",
        image::ImageFormat::WebP => "image/webp",
        image::ImageFormat::Gif => "image/gif",
        _ => return None,
    };
    Some(format!("data:{mime};base64,{}",base64::engine::general_purpose::STANDARD.encode(bytes)))
}

#[tauri::command]
pub async fn get_media_snapshot(app:tauri::AppHandle,provider:Option<String>)->Result<Option<MediaSnapshot>,String>{
let spotify_web=if let Some(name)=provider.as_deref(){
    let web=web_music_snapshot(&app,name);
    if name!="spotify" || web.as_ref().is_some_and(|s|s.playing){return Ok(web);}
    web
}else{None};
if provider.is_none(){
for name in ["spotify","youtube-music","apple-music","amazon-music"]{
    if let Some(snapshot)=web_music_snapshot(&app,name).filter(|s|s.playing){return Ok(Some(snapshot));}
}
}
run(move||{
    let session=match select_media_session(provider.as_deref(),None) {
        Ok(Some(session)) if spotify_web.is_none() || media_is_playing(&session) => session,
        Ok(_) => return Ok(spotify_web),
        Err(_) if spotify_web.is_some() => return Ok(spotify_web),
        Err(error) => return Err(error),
    };
    let props=session.TryGetMediaPropertiesAsync().and_then(|o|o.join()).map_err(|e|e.to_string())?;
    let timeline=session.GetTimelineProperties().ok();
    let start=timeline.as_ref().and_then(|t|t.StartTime().ok()).map(|t|t.Duration).unwrap_or(0);
    let end=timeline.as_ref().and_then(|t|t.EndTime().ok()).map(|t|t.Duration).unwrap_or(0);
    let position=timeline.as_ref().and_then(|t|t.Position().ok()).map(|t|t.Duration).unwrap_or(0);
    let playing=media_is_playing(&session);
    let source=session.SourceAppUserModelId().map(|s|s.to_string_lossy()).unwrap_or_default();
    let spotify=source.to_ascii_lowercase().contains("spotify");
    let controls=session.GetPlaybackInfo().and_then(|info|info.Controls()).map(|controls|MediaControls {
        previous: controls.IsPreviousEnabled().unwrap_or(false),
        toggle: controls.IsPlayPauseToggleEnabled().unwrap_or(false)
            || if playing { controls.IsPauseEnabled().unwrap_or(false) } else { controls.IsPlayEnabled().unwrap_or(false) },
        stop: controls.IsStopEnabled().unwrap_or(false) || (spotify && playing
            && (controls.IsPauseEnabled().unwrap_or(false) || controls.IsPlayPauseToggleEnabled().unwrap_or(false))),
        next: controls.IsNextEnabled().unwrap_or(false),
    }).unwrap_or_default();
    Ok(Some(MediaSnapshot {
        title: props.Title().map(|s|s.to_string_lossy()).unwrap_or_default(),
        artist: props.Artist().map(|s|s.to_string_lossy()).unwrap_or_default(),
        playing,
        source,
        position: ((position-start)as f64/10000000.0).max(0.0),
        duration: ((end-start)as f64/10000000.0).max(0.0),
        lyrics:String::new(),lyrics_open:false,has_video:false,
        thumbnail: provider.as_ref().and_then(|_|media_thumbnail(&props)),
        controls,
    }))
}).await
}
#[tauri::command]
pub async fn media_control(app:tauri::AppHandle,action:String,provider:Option<String>,source:Option<String>)->Result<(),String>{
let provider=provider.or_else(||source.as_deref().and_then(|s|s.strip_prefix("web:")).map(str::to_owned));
if let (Some(provider),Some(source))=(provider.as_deref(),source.as_deref()){
    if source==format!("web:{provider}"){
        return control_web_music(&app,provider,&action);
    }
}
if provider.as_deref().is_some_and(|name|name!="spotify") || (provider.is_some() && source.as_deref().map_or(true,str::is_empty)){
    return Err("Webプレーヤーで曲を選んでください".into());
}
run(move||{
    let expected_source=source.as_deref().filter(|source|!source.is_empty());
    let session=select_media_session(provider.as_deref(),expected_source)?.ok_or("再生セッションが見つかりません。プレーヤーを開いて曲を選択してください。")?;
    let result=match action.as_str(){
        "toggle" => {
            let can_toggle=session.GetPlaybackInfo().and_then(|info|info.Controls()).and_then(|controls|controls.IsPlayPauseToggleEnabled()).unwrap_or(false);
            if can_toggle { session.TryTogglePlayPauseAsync() }
            else if media_is_playing(&session) { session.TryPauseAsync() }
            else { session.TryPlayAsync() }
        },
        "next"=>session.TrySkipNextAsync(),
        "previous"=>session.TrySkipPreviousAsync(),
        "stop" if session.SourceAppUserModelId().is_ok_and(|id|id.to_string_lossy().to_ascii_lowercase().contains("spotify"))=>{
            if session.TryStopAsync().and_then(|result|result.join()).unwrap_or(false) {return Ok(());}
            if !media_is_playing(&session) {return Ok(());}
            if session.TryPauseAsync().and_then(|result|result.join()).unwrap_or(false) {return Ok(());}
            if !media_is_playing(&session) {return Ok(());}
            session.TryTogglePlayPauseAsync()
        },
        "stop"=>session.TryStopAsync(),
        _=>return Err("無効な再生操作です".into()),
    }.and_then(|o|o.join()).map_err(|e|e.to_string())?;
    if result{Ok(())}else{Err("このプレーヤーでは操作できません".into())}
}).await
}
#[derive(Serialize)]
pub struct BluetoothRow{name:String,battery:Option<u8>,id:String}
fn battery_property(value:windows::core::IInspectable)->Option<u8>{
    let value:IPropertyValue=value.cast().ok()?;
    value.GetUInt8().ok()
        .or_else(||value.GetUInt16().ok().and_then(|n|u8::try_from(n).ok()))
        .or_else(||value.GetInt16().ok().and_then(|n|u8::try_from(n).ok()))
        .or_else(||value.GetUInt32().ok().and_then(|n|u8::try_from(n).ok()))
        .or_else(||value.GetInt32().ok().and_then(|n|u8::try_from(n).ok()))
        .filter(|n|*n<=100)
}
#[tauri::command]
pub async fn get_bluetooth_devices()->Result<Vec<BluetoothRow>,String>{run(||{
    use windows::Devices::{Bluetooth::{BluetoothDevice,BluetoothLEDevice,BluetoothConnectionStatus},Enumeration::{DeviceInformation,DeviceInformationKind}};
    let props:windows_collections::IIterable<HSTRING>=vec![HSTRING::from("System.Devices.BatteryLife"),HSTRING::from("System.Devices.Aep.ContainerId")].into();
    let mut container_batteries=std::collections::HashMap::new();
    if let Ok(containers)=DeviceInformation::FindAllAsyncWithKindAqsFilterAndAdditionalProperties(&HSTRING::new(),&props,DeviceInformationKind::DeviceContainer).and_then(|o|o.join()) {
        for container in containers {
            let battery=container.Properties().and_then(|p|p.Lookup(&HSTRING::from("System.Devices.BatteryLife"))).ok().and_then(battery_property);
            if let (Ok(id),Some(battery))=(container.Id(),battery) {container_batteries.insert(id.to_string_lossy().trim_matches(['{','}']).to_ascii_lowercase(),battery);}
        }
    }
    let selectors=[BluetoothDevice::GetDeviceSelectorFromConnectionStatus(BluetoothConnectionStatus::Connected),BluetoothLEDevice::GetDeviceSelectorFromConnectionStatus(BluetoothConnectionStatus::Connected)];
    let mut rows=Vec::<BluetoothRow>::new();let mut successful=false;
    for filter in selectors.into_iter().flatten(){
        let found=DeviceInformation::FindAllAsyncWithKindAqsFilterAndAdditionalProperties(&filter,&props,DeviceInformationKind::AssociationEndpoint).and_then(|o|o.join());
        if let Ok(found)=found{successful=true;for item in found{
            let name=item.Name().map(|n|n.to_string_lossy()).unwrap_or_default();
            if name.is_empty(){continue;}
            let container=item.Properties().and_then(|p|p.Lookup(&HSTRING::from("System.Devices.Aep.ContainerId"))).ok().and_then(|v|v.cast::<IPropertyValue>().ok()).and_then(|v|v.GetGuid().ok()).map(|g|format!("{g:?}").trim_matches(['{','}']).to_ascii_lowercase());
            let id=container.clone().unwrap_or_else(||item.Id().map(|s|s.to_string_lossy()).unwrap_or_else(|_|name.clone()));
            let battery=item.Properties().and_then(|p|p.Lookup(&HSTRING::from("System.Devices.BatteryLife"))).ok().and_then(battery_property).or_else(||container.and_then(|id|container_batteries.get(&id).copied()));
            if let Some(old)=rows.iter_mut().find(|r|r.id==id){if old.battery.is_none(){old.battery=battery;}}else{rows.push(BluetoothRow{name,battery,id});}
        }}
    }
    if successful{Ok(rows)}else{Err("Bluetooth情報を取得できません".into())}
}).await}
#[tauri::command]
pub async fn show_desktop()->Result<(),String>{run(||{
    use windows::Win32::{UI::Shell::{Shell,IShellDispatch4},System::Com::{CoCreateInstance,CLSCTX_LOCAL_SERVER}};
    let shell:IShellDispatch4=unsafe{CoCreateInstance(&Shell,None,CLSCTX_LOCAL_SERVER)}.map_err(|e|e.to_string())?;
    unsafe{shell.ToggleDesktop()}.map_err(|e|e.to_string())
}).await}
fn send_windows_shortcut(
    code: windows::Win32::UI::Input::KeyboardAndMouse::VIRTUAL_KEY,
    flags: windows::Win32::UI::Input::KeyboardAndMouse::KEYBD_EVENT_FLAGS,
    error: &str,
) -> Result<(), String> {
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYBD_EVENT_FLAGS,
        KEYEVENTF_EXTENDEDKEY, KEYEVENTF_KEYUP, VIRTUAL_KEY, VK_LWIN,
    };
    fn key(code: VIRTUAL_KEY, flags: KEYBD_EVENT_FLAGS) -> INPUT {
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: code, dwFlags: flags, ..Default::default() } },
        }
    }
    let events = [
        key(VK_LWIN, KEYEVENTF_EXTENDEDKEY),
        key(code, flags),
        key(code, flags | KEYEVENTF_KEYUP),
        key(VK_LWIN, KEYEVENTF_EXTENDEDKEY | KEYEVENTF_KEYUP),
    ];
    let size = std::mem::size_of::<INPUT>() as i32;
    let sent = unsafe { SendInput(&events, size) };
    if sent as usize != events.len() {
        if sent != 0 { unsafe { SendInput(&events[2..], size); } }
        return Err(error.into());
    }
    Ok(())
}
#[tauri::command]
pub async fn open_task_view() -> Result<(), String> {
    use windows::Win32::UI::Input::KeyboardAndMouse::{KEYBD_EVENT_FLAGS,VK_TAB};
    send_windows_shortcut(VK_TAB, KEYBD_EVENT_FLAGS(0), "Windowsのタスクビューを開けませんでした")
}

#[tauri::command]
pub async fn capture_full_screen(window: tauri::WebviewWindow) -> Result<(), String> {
    use windows::Win32::UI::Input::KeyboardAndMouse::{KEYEVENTF_EXTENDEDKEY,VK_SNAPSHOT};
    if !window.label().starts_with("dock-") {return Err("ドックから実行してください".into());}
    send_windows_shortcut(VK_SNAPSHOT, KEYEVENTF_EXTENDEDKEY, "全画面を撮影できませんでした")
}
// Only Windows' built-in backlight provider is used. External monitors without
// WMI brightness support report unsupported rather than a fabricated value.
fn brightness_script(script:String)->Result<String,String>{
    use std::{process::{Command,Stdio},os::windows::process::CommandExt};
    let mut child=Command::new("powershell.exe").args(["-NoProfile","-NonInteractive","-Command",&script]).creation_flags(0x08000000).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().map_err(|e|e.to_string())?;
    let start=Instant::now();
    loop{if let Some(status)=child.try_wait().map_err(|e|e.to_string())?{if !status.success(){return Err("明るさの制御に未対応です".into());}break;}if start.elapsed()>Duration::from_secs(4){let _=child.kill();let _=child.wait();return Err("明るさの取得がタイムアウトしました".into());}std::thread::sleep(Duration::from_millis(50));}
    let mut output=String::new();if let Some(mut pipe)=child.stdout.take(){let _=pipe.read_to_string(&mut output);}Ok(output.trim().to_string())
}
#[tauri::command]
pub async fn get_brightness()->Result<u8,String>{run(||brightness_script("$b=Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness -ErrorAction Stop | Where-Object Active | Select-Object -First 1; if($null -eq $b){exit 2}; [Console]::Write($b.CurrentBrightness)".into())?.parse::<u8>().ok().filter(|n|*n<=100).ok_or_else(||"明るさの取得に未対応です".into())).await}
#[tauri::command]
pub async fn set_brightness(value:u8)->Result<(),String>{if value>100{return Err("明るさは0〜100です".into());}run(move||{brightness_script(format!("$m=Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods -ErrorAction Stop | Where-Object Active; if(!$m){{exit 2}}; $m | Invoke-CimMethod -MethodName WmiSetBrightness -Arguments @{{Timeout=1;Brightness=[byte]{value}}} -ErrorAction Stop | Out-Null"))?;Ok(())}).await}
