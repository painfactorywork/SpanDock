use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde::Serialize;
use std::{ptr, sync::Mutex, time::{Duration, Instant}};
use windows::{core::{GUID, PCWSTR}, Win32::{Foundation::HANDLE, NetworkManagement::WiFi::*}};

struct Client(HANDLE);
impl Client {
    fn open() -> Result<Self, String> {
        let mut handle = HANDLE::default();
        let mut version = 0;
        check(unsafe { WlanOpenHandle(2, None, &mut version, &mut handle) })?;
        Ok(Self(handle))
    }
}
impl Drop for Client {
    fn drop(&mut self) { unsafe { WlanCloseHandle(self.0, None); } }
}

struct WlanList<T>(*mut T);
impl<T> Drop for WlanList<T> {
    fn drop(&mut self) {
        if !self.0.is_null() { unsafe { WlanFreeMemory(self.0.cast()); } }
    }
}

fn check(code: u32) -> Result<(), String> {
    match code {
        0 => Ok(()),
        5 => Err("Windowsの位置情報アクセスが許可されていないため、SSIDを取得できません".into()),
        _ => Err(format!("WindowsのWi-Fi操作を利用できません（{code}）")),
    }
}

struct Network {
    adapter: GUID,
    native: WLAN_AVAILABLE_NETWORK,
    id: String,
}

#[derive(Serialize)]
pub struct WifiNetwork {
    id: String,
    name: String,
    signal: u32,
    connected: bool,
    can_connect: bool,
}

impl Network {
    fn connected(&self) -> bool { self.native.dwFlags & WLAN_AVAILABLE_NETWORK_CONNECTED != 0 }
    fn saved(&self) -> bool {
        self.native.dwFlags & WLAN_AVAILABLE_NETWORK_HAS_PROFILE != 0 && self.native.strProfileName[0] != 0
    }
    fn can_connect(&self) -> bool {
        self.native.bNetworkConnectable.as_bool() && (self.saved() || !self.native.bSecurityEnabled.as_bool())
    }
    fn ssid(&self) -> &[u8] {
        let ssid = &self.native.dot11Ssid;
        &ssid.ucSSID[..(ssid.uSSIDLength as usize).min(ssid.ucSSID.len())]
    }
}

fn networks(client: &Client) -> Result<Vec<Network>, String> {
    let mut interfaces = WlanList(ptr::null_mut::<WLAN_INTERFACE_INFO_LIST>());
    check(unsafe { WlanEnumInterfaces(client.0, None, &mut interfaces.0) })?;
    let mut results = Vec::new();
    let mut error = None;
    let mut completed = false;
    if interfaces.0.is_null() { return Ok(results); }
    let count = unsafe { (*interfaces.0).dwNumberOfItems as usize };
    let start = unsafe { ptr::addr_of!((*interfaces.0).InterfaceInfo).cast::<WLAN_INTERFACE_INFO>() };
    for interface in unsafe { std::slice::from_raw_parts(start, count) } {
        let mut list = WlanList(ptr::null_mut::<WLAN_AVAILABLE_NETWORK_LIST>());
        let status = unsafe { WlanGetAvailableNetworkList(client.0, &interface.InterfaceGuid, 0, None, &mut list.0) };
        if let Err(message) = check(status) { error = Some(message); continue; }
        completed = true;
        if list.0.is_null() { continue; }
        let count = unsafe { (*list.0).dwNumberOfItems as usize };
        let start = unsafe { ptr::addr_of!((*list.0).Network).cast::<WLAN_AVAILABLE_NETWORK>() };
        for native in unsafe { std::slice::from_raw_parts(start, count) } {
            if native.dot11Ssid.uSSIDLength == 0 || native.dot11BssType != dot11_BSS_type_infrastructure { continue; }
            let mut network = Network { adapter: interface.InterfaceGuid, native: *native, id: String::new() };
            network.id = format!("{:?}.{}.{}", network.adapter, URL_SAFE_NO_PAD.encode(network.ssid()), native.bSecurityEnabled.as_bool());
            results.push(network);
        }
    }
    if !completed {
        if let Some(error) = error { return Err(error); }
    }
    results.sort_by_key(|network| (std::cmp::Reverse(network.connected()), std::cmp::Reverse(network.can_connect()), std::cmp::Reverse(network.native.wlanSignalQuality)));
    let mut seen = std::collections::HashSet::new();
    results.retain(|network| seen.insert(network.id.clone()));
    Ok(results)
}

#[tauri::command]
pub async fn list_wifi_networks() -> Result<Vec<WifiNetwork>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let client = Client::open()?;
        Ok(networks(&client)?.into_iter().take(12).map(|network| {
            let name: String = String::from_utf8_lossy(network.ssid()).chars().filter(|c| !c.is_control()).collect();
            WifiNetwork {name: if name.is_empty() {"名前のないネットワーク".into()} else {name}, signal: network.native.wlanSignalQuality.min(100),
                connected: network.connected(), can_connect: network.can_connect(), id: network.id}
        }).collect())
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn connect_wifi_network(id: String) -> Result<(), String> {
    static CONNECTING: Mutex<()> = Mutex::new(());
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = CONNECTING.try_lock().map_err(|_| "別のWi-Fiに接続中です".to_string())?;
        let client = Client::open()?;
        let selected = networks(&client)?.into_iter().find(|network| network.id == id)
            .ok_or_else(|| "選択したSSIDが見つかりません。メニューを開き直してください".to_string())?;
        if selected.connected() { return Ok(()); }
        if !selected.can_connect() { return Err("WindowsのWi-Fi設定で認証情報を入力してください".into()); }
        let mut ssid = selected.native.dot11Ssid;
        let mut params = WLAN_CONNECTION_PARAMETERS {
            wlanConnectionMode: wlan_connection_mode_discovery_unsecure,
            pDot11Ssid: &mut ssid,
            dot11BssType: dot11_BSS_type_infrastructure,
            ..Default::default()
        };
        if selected.saved() {
            params.wlanConnectionMode = wlan_connection_mode_profile;
            params.strProfile = PCWSTR(selected.native.strProfileName.as_ptr());
        }
        check(unsafe { WlanConnect(client.0, &selected.adapter, &params, None) })?;
        let deadline = Instant::now() + Duration::from_secs(10);
        while Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(500));
            if networks(&client)?.iter().any(|network| network.id == id && network.connected()) { return Ok(()); }
        }
        Err("Wi-Fiへの接続を確認できませんでした。WindowsのWi-Fi設定で状態を確認してください".into())
    }).await.map_err(|e| e.to_string())?
}
