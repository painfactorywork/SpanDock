use serde::Serialize;

#[tauri::command]
pub async fn get_recycle_count() -> Result<i64, String> {
    tauri::async_runtime::spawn_blocking(|| {
        use windows::Win32::UI::Shell::{SHQueryRecycleBinW, SHQUERYRBINFO};
        let mut info = SHQUERYRBINFO { cbSize: std::mem::size_of::<SHQUERYRBINFO>() as u32, ..Default::default() };
        unsafe { SHQueryRecycleBinW(None, &mut info) }.map_err(|e| e.to_string())?;
        Ok(info.i64NumItems)
    }).await.map_err(|e| e.to_string())?
}

// Keep Windows' own confirmation dialog; never silently delete on menu selection.
pub fn empty_recycle_bin() -> Result<(), String> {
    use windows::{core::PCWSTR, Win32::UI::Shell::SHEmptyRecycleBinW};
    static EMPTYING: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = EMPTYING.try_lock().map_err(|_| "ゴミ箱の操作中です".to_string())?;
    match unsafe { SHEmptyRecycleBinW(None, PCWSTR::null(), 0) } {
        Ok(()) => Ok(()),
        Err(error) if error.code().0 as u32 == 0x80004004 || error.code().0 as u32 == 0x800704C7 => Ok(()),
        Err(error) => Err(format!("ゴミ箱を空にできませんでした: {error}")),
    }
}

#[derive(Serialize)]
pub struct Snapshot { battery: Option<u8>, charging: bool, language: String, recycle_items: i64, recycle_bytes: i64, temperature: Option<f32> }

#[tauri::command]
pub async fn get_native_snapshot() -> Result<Snapshot, String> {
    tauri::async_runtime::spawn_blocking(read_snapshot).await.map_err(|e| e.to_string())
}

fn read_snapshot() -> Snapshot {
    use windows::Win32::{System::Power::{GetSystemPowerStatus,SYSTEM_POWER_STATUS},UI::{Input::KeyboardAndMouse::GetKeyboardLayout,WindowsAndMessaging::{GetForegroundWindow,GetWindowThreadProcessId},Shell::{SHQueryRecycleBinW,SHQUERYRBINFO}}};
    let mut power=SYSTEM_POWER_STATUS::default();
    let power_ok=unsafe {GetSystemPowerStatus(&mut power)}.is_ok();
    // Read the keyboard layout from the foreground application's thread so the
    // widget follows the active Windows IME instead of DualDock's own thread.
    let foreground=unsafe {GetForegroundWindow()};
    let thread=unsafe {GetWindowThreadProcessId(foreground,None)};
    let language=(unsafe {GetKeyboardLayout(thread)}.0 as usize & 0xffff) as u16;
    let label=match language {0x0411=>"日本語".into(),0x0409=>"ENG".into(),0x0809=>"ENG UK".into(),0x0412=>"한국어".into(),0x0804=>"中文".into(),_=>format!("{:04X}",language)};
    let mut recycle=SHQUERYRBINFO {cbSize:std::mem::size_of::<SHQUERYRBINFO>() as u32,..Default::default()};
    let _=unsafe {SHQueryRecycleBinW(None,&mut recycle)};
    let components=sysinfo::Components::new_with_refreshed_list();
    let temperature=components.iter().map(|c|c.temperature()).filter(|t|t.is_finite()&&*t>0.0).max_by(|a,b|a.total_cmp(b));
    Snapshot {battery:if power_ok&&power.BatteryLifePercent<=100 {Some(power.BatteryLifePercent)}else{None},charging:power.ACLineStatus==1,language:label,recycle_items:recycle.i64NumItems,recycle_bytes:recycle.i64Size,temperature}
}
