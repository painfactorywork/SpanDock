use std::{collections::HashMap,sync::{Arc,Mutex,OnceLock},path::PathBuf};
use base64::Engine;
use windows::{core::PCWSTR,Win32::{Storage::FileSystem::FILE_FLAGS_AND_ATTRIBUTES,System::Com::{CoInitializeEx,CoUninitialize,CoTaskMemFree,COINIT_APARTMENTTHREADED},Graphics::Gdi::{GetObjectW,GetDC,ReleaseDC,GetDIBits,DeleteObject,HBITMAP,BITMAP,BITMAPINFO,BITMAPINFOHEADER,DIB_RGB_COLORS},Foundation::SIZE,UI::{Shell::{IShellItemImageFactory,SHCreateItemFromParsingName,SIIGBF_ICONONLY,SHGetFileInfoW,SHParseDisplayName,SHFILEINFOW,SHGFI_ICON,SHGFI_LARGEICON,SHGFI_PIDL},WindowsAndMessaging::DestroyIcon}}};
static CACHE:OnceLock<Mutex<HashMap<String,Option<String>>>>=OnceLock::new();
fn disk_key(path:&str)->String{
    use std::hash::{Hash,Hasher};
    let metadata=std::fs::metadata(path).ok();
    let mut hash=std::collections::hash_map::DefaultHasher::new();
    "dualdock-icon-v3".hash(&mut hash);path.hash(&mut hash);
    metadata.as_ref().map(|m|m.len()).hash(&mut hash);
    metadata.and_then(|m|m.modified().ok()).hash(&mut hash);
    format!("{:016x}",hash.finish())
}
fn disk_path(path:&str)->Option<PathBuf>{
    Some(PathBuf::from(std::env::var_os("LOCALAPPDATA")?).join("com.dualdock.app").join("icon-cache-v3").join(format!("{}.json",disk_key(path))))
}
fn visible_png(source:&str)->bool{
    let Some(encoded)=source.strip_prefix("data:image/png;base64,") else{return false};
    if encoded.len()>700000{return false;}
    let Ok(bytes)=base64::engine::general_purpose::STANDARD.decode(encoded) else{return false};
    let Ok(image)=image::load_from_memory_with_format(&bytes,image::ImageFormat::Png) else{return false};
    image.width()>0&&image.height()>0&&image.width()<=1024&&image.height()<=1024&&image.to_rgba8().pixels().any(|pixel|pixel.0[3]!=0)
}
fn read_disk(path:&str)->Option<String>{
    let file=disk_path(path)?;
    let metadata=std::fs::metadata(&file).ok()?;
    if metadata.len()>720000||metadata.modified().ok()?.elapsed().ok()?.as_secs()>7*86400{return None;}
    let record:serde_json::Value=serde_json::from_str(&std::fs::read_to_string(file).ok()?).ok()?;
    if record["target"].as_str()!=Some(path){return None;}
    let source=record["source"].as_str()?;
    visible_png(source).then(||source.to_owned())
}
fn save_disk(path:&str,source:&str){
    if !visible_png(source){return;}
    let Some(file)=disk_path(path) else{return};
    let Some(directory)=file.parent() else{return};
    if std::fs::create_dir_all(directory).is_err(){return;}
    let record=serde_json::json!({"target":path,"source":source});
    let _=std::fs::write(file,record.to_string());
}
pub fn normalize_target(path: &str) -> String {
    let path = path.trim().trim_matches('"');
    if path.to_ascii_lowercase().starts_with("shell:appsfolder") {
        let id = path[16..].trim_start_matches(['\\', '/']);
        return format!("shell:AppsFolder\\{id}");
    }
    // Imported shortcuts can refer to the previous Windows user profile.
    if !std::path::Path::new(path).exists() && path.to_ascii_lowercase().starts_with("c:\\users\\") {
        if let Some((_, suffix)) = path[9..].split_once('\\') {
            if let Some(home) = std::env::var_os("USERPROFILE") {
                let candidate = PathBuf::from(home).join(suffix);
                if candidate.is_file() { return candidate.to_string_lossy().into_owned(); }
            }
        }
    }
    path.to_string()
}
fn lookup(path:String)->Option<String>{
    let path = normalize_target(&path);
    if let Some(id)=path.strip_prefix("window:").and_then(|s|s.parse::<isize>().ok()){return running_window_png(id);}
    let cache=CACHE.get_or_init(||Mutex::new(HashMap::new()));
    if let Some(value)=cache.lock().ok()?.get(&path){return value.clone();}
    if path=="dualdock:start" {return None;}
    if let Some(source)=read_disk(&path){
        if let Ok(mut entries)=cache.lock(){entries.insert(path,Some(source.clone()));}
        return Some(source);
    }
    let mut resolved=match path.to_ascii_lowercase().as_str() {
        "explorer"|"explorer.exe" => "explorer.exe".to_string(),
        "notepad"|"notepad.exe" => "notepad.exe".to_string(),
        "calc"|"calc.exe" => "calc.exe".to_string(),
        "msedge"|"msedge.exe" => "msedge.exe".to_string(),
        "wt"|"wt.exe"|"windows terminal" => "wt.exe".to_string(),
        _ => path.clone(),
    };
    if let Some(id)=path.strip_prefix("shell:AppsFolder\\"){resolved=format!("::{{4234d49b-0245-4df3-b780-3893943456e1}}\\{id}");}
    if !path.contains(['\\','/']) && !path.contains(':') {
        let filename=if path.to_lowercase().ends_with(".exe"){path.clone()}else{format!("{path}.exe")};
        let mut candidates=Vec::<PathBuf>::new();
        if let Some(windir)=std::env::var_os("WINDIR"){candidates.push(PathBuf::from(windir).join("System32").join(&filename));}
        if let Some(paths)=std::env::var_os("PATH"){candidates.extend(std::env::split_paths(&paths).map(|p|p.join(&filename)));}
        if let Some(found)=candidates.into_iter().find(|p|p.is_file()){resolved=found.to_string_lossy().into_owned();}
    }
    let wide:Vec<u16>=resolved.encode_utf16().chain(Some(0)).collect();
    let mut info=SHFILEINFOW::default();
    let initialized=unsafe{CoInitializeEx(None,COINIT_APARTMENTTHREADED)}.is_ok();
    // AppsFolder and packaged shortcuts need Shell item artwork, not an exe type icon.
    let shell_image = package_asset_png(&path)
        .or_else(|| desktop_icon_png(&resolved))
        .or_else(|| shell_asset_png(&wide))
        .or_else(|| shell_item_png(&wide));
    let result=if shell_image.is_some() { 0 } else { unsafe{
        if resolved.starts_with("shell:") || resolved.starts_with("::{") {
            let mut pidl=std::ptr::null_mut();
            if SHParseDisplayName(PCWSTR(wide.as_ptr()),None,&mut pidl,0,None).is_ok(){
                let result=SHGetFileInfoW(PCWSTR(pidl as _),FILE_FLAGS_AND_ATTRIBUTES(0),Some(&mut info),std::mem::size_of::<SHFILEINFOW>() as u32,SHGFI_ICON|SHGFI_LARGEICON|SHGFI_PIDL);
                CoTaskMemFree(Some(pidl as _));result
            }else{0}
        } else {SHGetFileInfoW(PCWSTR(wide.as_ptr()),FILE_FLAGS_AND_ATTRIBUTES(0),Some(&mut info),std::mem::size_of::<SHFILEINFOW>() as u32,SHGFI_ICON|SHGFI_LARGEICON)}
    }};
    let image=if shell_image.is_some() { shell_image } else if result!=0&&!info.hIcon.is_invalid(){
        let png=systray_util::icon_png(info.hIcon.0 as isize).ok();
        unsafe{let _=DestroyIcon(info.hIcon);}
        png.map(|bytes|format!("data:image/png;base64,{}",base64::engine::general_purpose::STANDARD.encode(bytes)))
    }else{None};
    if initialized{unsafe{CoUninitialize();}}
    let image=image.filter(|source|visible_png(source));
    if let Some(source)=&image{save_disk(&path,source);}
    if image.is_some() { if let Ok(mut cache)=cache.lock(){
        if cache.len() >= 256 { cache.clear(); }
        cache.insert(path,image.clone());
    }}
    image
}
// Read a shortcut without resolving or launching its target.
fn shortcut_artwork(path: &str) -> Option<String> {
    use windows::{core::Interface, Win32::{System::Com::{CoCreateInstance, IPersistFile,
        CLSCTX_INPROC_SERVER, STGM_READ}, UI::Shell::{IShellLinkW, ShellLink}}};
    let path: Vec<u16> = path.encode_utf16().chain(Some(0)).collect();
    let link: IShellLinkW = unsafe { CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER) }.ok()?;
    unsafe { link.cast::<IPersistFile>().ok()?.Load(PCWSTR(path.as_ptr()), STGM_READ) }.ok()?;
    let mut buffer = vec![0u16; 32768];
    let mut index = 0;
    let text = |buffer: &[u16]| {
        let end = buffer.iter().position(|&byte| byte == 0).unwrap_or(buffer.len());
        String::from_utf16_lossy(&buffer[..end])
    };
    if unsafe { link.GetIconLocation(&mut buffer, &mut index) }.is_ok() && buffer[0] != 0 {
        let location = text(&buffer);
        let mut expanded = String::new();
        for (position, part) in location.split('%').enumerate() {
            if position % 2 == 0 { expanded.push_str(part); }
            else { expanded.push_str(&std::env::var(part).unwrap_or_else(|_| format!("%{part}%"))); }
        }
        if let Some(icon) = resource_icon_png(expanded.trim_matches('"'), index) {
            return Some(icon);
        }
    }
    buffer.fill(0);
    unsafe { link.GetPath(&mut buffer, std::ptr::null_mut(), 0) }.ok()?;
    resource_icon_png(&text(&buffer), 0)
}

fn desktop_icon_png(path: &str) -> Option<String> {
    let extension = std::path::Path::new(path).extension()?.to_str()?.to_ascii_lowercase();
    match extension.as_str() {
        "lnk" => shortcut_artwork(path),
        "exe" | "ico" | "dll" => resource_icon_png(path, 0),
        _ => None,
    }
}

fn resource_icon_png(path: &str, index: i32) -> Option<String> {
    use windows::Win32::UI::{Shell::SHDefExtractIconW, WindowsAndMessaging::HICON};
    if !std::path::Path::new(path).is_file() { return None; }
    let path: Vec<u16> = path.encode_utf16().chain(Some(0)).collect();
    for size in [256, 128, 64, 32] {
        let mut icon = HICON::default();
        let status = unsafe { SHDefExtractIconW(PCWSTR(path.as_ptr()), index, 0, Some(&mut icon), None, size) };
        if icon.is_invalid() { continue; }
        let bytes = status.is_ok().then(|| systray_util::icon_png(icon.0 as isize).ok()).flatten();
        unsafe { let _ = DestroyIcon(icon); }
        if let Some(bytes) = bytes {
            let source = format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes));
            if visible_png(&source) { return Some(source); }
        }
    }
    None
}

fn running_window_png(id:isize)->Option<String>{
    use windows::Win32::{Foundation::{HWND,WPARAM,LPARAM},UI::WindowsAndMessaging::{SendMessageTimeoutW,SMTO_ABORTIFHUNG,WM_GETICON,ICON_BIG,ICON_SMALL2,ICON_SMALL,GetClassLongPtrW,GCLP_HICON,GCLP_HICONSM,HICON,CopyIcon}};
    if !crate::app_windows::snapshot().iter().any(|w|w.id==id){return None;}
    let hwnd=HWND(id as _);let mut icon=0usize;
    for size in [ICON_BIG,ICON_SMALL2,ICON_SMALL]{
        unsafe{SendMessageTimeoutW(hwnd,WM_GETICON,WPARAM(size as usize),LPARAM(0),SMTO_ABORTIFHUNG,100,Some(&mut icon));}
        if icon!=0{break;}
    }
    if icon==0{icon=unsafe{GetClassLongPtrW(hwnd,GCLP_HICON)};}
    if icon==0{icon=unsafe{GetClassLongPtrW(hwnd,GCLP_HICONSM)};}
    if icon==0{return None;}
    let copied=unsafe{CopyIcon(HICON(icon as _))}.ok()?;
    let bytes=systray_util::icon_png(copied.0 as isize).ok();
    unsafe{let _=DestroyIcon(copied);}
    bytes.map(|b|format!("data:image/png;base64,{}",base64::engine::general_purpose::STANDARD.encode(b)))
}

// Read the package's real artwork before attempting Shell bitmap conversion.
// Store/desktop-bridge apps expose these paths through the AppsFolder item.
fn shell_asset_png(wide: &[u16]) -> Option<String> {
    use windows::{core::HRESULT, Win32::{Foundation::PROPERTYKEY,UI::Shell::IShellItem2}};
    #[link(name="propsys")]
    unsafe extern "system" { fn PSGetPropertyKeyFromName(name:*const u16,key:*mut PROPERTYKEY)->HRESULT; }
    let item:IShellItem2=unsafe{SHCreateItemFromParsingName(PCWSTR(wide.as_ptr()),None)}.ok()?;
    let property=|name:&str|->Option<String>{
        let name:Vec<u16>=name.encode_utf16().chain(Some(0)).collect();let mut key=PROPERTYKEY::default();
        unsafe{PSGetPropertyKeyFromName(name.as_ptr(),&mut key)}.ok().ok()?;
        let value=unsafe{item.GetString(&key)}.ok()?;
        let text=unsafe{value.to_string()}.ok();unsafe{CoTaskMemFree(Some(value.0.cast()))};text
    };
    let root=PathBuf::from(property("System.AppUserModel.PackageInstallPath")?);
    let relative=property("System.Tile.SmallLogoPath")?;
    read_asset_png(root,relative)
}
fn read_asset_png(root:PathBuf,relative:String)->Option<String>{
    let base=root.join(relative);let parent=base.parent()?;let stem=base.file_stem()?.to_string_lossy();
    let mut candidates=Vec::new();
    for size in [256, 192, 128, 96, 80, 64, 48] {
        candidates.push(parent.join(format!("{stem}.targetsize-{size}_altform-unplated.png")));
        candidates.push(parent.join(format!("{stem}.targetsize-{size}.png")));
    }
    for scale in [400, 200, 150, 100] {
        candidates.push(parent.join(format!("{stem}.scale-{scale}.png")));
    }
    candidates.push(base);
    for path in candidates {if let Ok(bytes)=std::fs::read(path){if bytes.starts_with(b"\x89PNG\r\n\x1a\n"){return Some(format!("data:image/png;base64,{}",base64::engine::general_purpose::STANDARD.encode(bytes)));}}}
    None
}

fn package_asset_png(path:&str)->Option<String>{
    use std::{process::{Command,Stdio},os::windows::process::CommandExt,io::Read,time::{Instant,Duration}};
    let id=path.strip_prefix("shell:AppsFolder\\")?;
    let script="[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);$s=New-Object -ComObject Shell.Application;$a=$s.Namespace('shell:AppsFolder').ParseName($env:DD_ICON_ID);if(!$a){exit 2};@{root=$a.ExtendedProperty('System.AppUserModel.PackageInstallPath');logo=$a.ExtendedProperty('System.Tile.SmallLogoPath')}|ConvertTo-Json -Compress";
    let mut child=Command::new("powershell.exe").args(["-NoProfile","-NonInteractive","-Command",script]).env("DD_ICON_ID",id).creation_flags(0x08000000).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().ok()?;
    let start=Instant::now();
    loop{match child.try_wait(){Ok(Some(status))=>{if !status.success(){return None;}break;},Ok(None)=>{},Err(_)=>return None};if start.elapsed()>Duration::from_secs(3){let _=child.kill();let _=child.wait();return None;}std::thread::sleep(Duration::from_millis(30));}
    let mut bytes=Vec::new();child.stdout.take()?.read_to_end(&mut bytes).ok()?;
    let data:serde_json::Value=serde_json::from_slice(&bytes).ok()?;
    read_asset_png(PathBuf::from(data["root"].as_str()?),data["logo"].as_str()?.to_string())
}

pub fn export_icon_check(directory:&std::path::Path)->Result<(),String>{
    std::fs::create_dir_all(directory).map_err(|e|e.to_string())?;
    let apps=[("Claude","shell:AppsFolder\\Claude_pzs8sxrjxfjjc!Claude"),("Store","shell:AppsFolder\\Microsoft.WindowsStore_8wekyb3d8bbwe!App"),("Photos","shell:AppsFolder\\Microsoft.OneDrive.Photos_8wekyb3d8bbwe!OneDrive.App"),("Office","shell:AppsFolder\\Microsoft.MicrosoftOfficeHub_8wekyb3d8bbwe!Microsoft.MicrosoftOfficeHub")];
    let mut results=Vec::new();
    for (name,path) in apps {let icon=lookup(path.into());if let Some(bytes)=icon.as_ref().and_then(|s|s.split_once(',')).and_then(|(_,s)|base64::engine::general_purpose::STANDARD.decode(s).ok()){std::fs::write(directory.join(format!("{name}.png")),bytes).map_err(|e|e.to_string())?;}results.push(serde_json::json!({"app":name,"retrieved":icon.is_some()}));}
    std::fs::write(directory.join("results.json"),serde_json::to_vec_pretty(&results).map_err(|e|e.to_string())?).map_err(|e|e.to_string())
}
// HBITMAP ownership stays here; COM interfaces are dropped on the worker thread.
fn shell_item_png(wide: &[u16]) -> Option<String> {
    let factory: IShellItemImageFactory = unsafe {
        SHCreateItemFromParsingName(PCWSTR(wide.as_ptr()), None)
    }.ok()?;
    for size in [256, 64] {
        if let Ok(bitmap) = unsafe { factory.GetImage(SIZE { cx: size, cy: size }, SIIGBF_ICONONLY) } {
            let result = bitmap_png(bitmap);
            unsafe { let _ = DeleteObject(bitmap.into()); }
            if result.is_some() { return result; }
        }
    }
    None
}
fn bitmap_png(bitmap: HBITMAP) -> Option<String> {
    let mut object = BITMAP::default();
    if unsafe { GetObjectW(bitmap.into(), std::mem::size_of::<BITMAP>() as i32,
        Some((&mut object as *mut BITMAP).cast())) } == 0 { return None; }
    let width = u32::try_from(object.bmWidth).ok()?;
    let height = object.bmHeight.unsigned_abs();
    if width == 0 || height == 0 || width > 512 || height > 512 { return None; }
    let mut pixels = vec![0u8; (width * height * 4) as usize];
    let mut info = BITMAPINFO { bmiHeader: BITMAPINFOHEADER {
        biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
        biWidth: width as i32, biHeight: -(height as i32), biPlanes: 1, biBitCount: 32,
        ..Default::default()
    }, ..Default::default() };
    let dc = unsafe { GetDC(None) };
    if dc.is_invalid() { return None; }
    let lines = unsafe { GetDIBits(dc, bitmap, 0, height, Some(pixels.as_mut_ptr().cast()), &mut info, DIB_RGB_COLORS) };
    unsafe { ReleaseDC(None, dc); }
    if lines != height as i32 { return None; }
    // Shell bitmaps without alpha need the HICON transparency mask instead.
    if pixels.chunks_exact(4).all(|pixel| pixel[3] == 0) { return None; }
    for pixel in pixels.chunks_exact_mut(4) {
        pixel.swap(0, 2); // BGRA -> RGBA
        if pixel[3] > 0 && pixel[3] < 255 {
            let alpha = pixel[3] as u32;
            for component in &mut pixel[..3] { *component = ((*component as u32 * 255 + alpha / 2) / alpha).min(255) as u8; }
        }
    }
    let image = image::RgbaImage::from_raw(width, height, pixels)?;
    let mut png = std::io::Cursor::new(Vec::new());
    image.write_to(&mut png, image::ImageFormat::Png).ok()?;
    Some(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png.into_inner())))
}

#[tauri::command]
pub async fn get_app_icon(path: String) -> Result<Option<String>, String> {
    // A stalled Shell extension must not create unlimited blocking threads.
    static GATE: OnceLock<Arc<tokio::sync::Semaphore>> = OnceLock::new();
    let gate = GATE.get_or_init(|| Arc::new(tokio::sync::Semaphore::new(2))).clone();
    // Serve cached results without consuming a worker slot.
    if let Some(value) = CACHE.get().and_then(|c| c.lock().ok()?.get(&path).cloned()).flatten() {
        return Ok(Some(value));
    }
    let permit = gate.try_acquire_owned().map_err(|_| "アイコン取得中です。後で再試行してください".to_string())?;
    let task = tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit; // Retained even if the caller times out.
        lookup(path)
    });
    tokio::time::timeout(std::time::Duration::from_secs(4), task).await
        .map_err(|_| "アイコン取得がタイムアウトしました".to_string())?
        .map_err(|_| "アイコンを取得できません".into())
}
