use gio::glib::{
    variant::{ObjectPath, ToVariant},
    Variant,
};
use serde::Serialize;
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    process::Command,
};

type BluezObjects = HashMap<ObjectPath, HashMap<String, HashMap<String, Variant>>>;

fn bluetooth_objects() -> Result<(gio::DBusConnection, BluezObjects), String> {
    let bus = gio::bus_get_sync(gio::BusType::System, None::<&gio::Cancellable>)
        .map_err(|error| error.to_string())?;
    let reply = bus
        .call_sync(
            Some("org.bluez"),
            "/",
            "org.freedesktop.DBus.ObjectManager",
            "GetManagedObjects",
            None,
            None,
            gio::DBusCallFlags::NONE,
            3000,
            None::<&gio::Cancellable>,
        )
        .map_err(|error| error.to_string())?;
    let (objects,) = reply
        .get::<(BluezObjects,)>()
        .ok_or("Bluetooth機器を読み取れませんでした")?;
    Ok((bus, objects))
}

#[derive(Serialize)]
pub struct BluetoothRow {
    name: String,
    battery: Option<u8>,
    id: String,
}

#[tauri::command]
pub async fn get_bluetooth_devices() -> Result<Vec<BluetoothRow>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let (_, objects) = bluetooth_objects()?;
        let mut devices: Vec<_> = objects
            .into_iter()
            .filter_map(|(path, interfaces)| {
                let device = interfaces.get("org.bluez.Device1")?;
                if !device.get("Connected")?.get::<bool>()? {
                    return None;
                }
                let name = device
                    .get("Alias")
                    .or_else(|| device.get("Name"))
                    .or_else(|| device.get("Address"))?
                    .get::<String>()?;
                let battery = interfaces
                    .get("org.bluez.Battery1")
                    .and_then(|properties| properties.get("Percentage"))
                    .and_then(|value| value.get::<u8>())
                    .filter(|level| *level <= 100);
                Some(BluetoothRow {
                    name,
                    battery,
                    id: path.into(),
                })
            })
            .collect();
        devices.sort_by_cached_key(|device| device.name.to_lowercase());
        Ok(devices)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[derive(Serialize)]
pub struct RadioSnapshot {
    wifi: Option<bool>,
    bluetooth: Option<bool>,
}

#[derive(Serialize)]
pub struct WifiNetwork {
    id: String,
    name: String,
    signal: u32,
    connected: bool,
    can_connect: bool,
}

fn nmcli(args: &[&str]) -> Result<String, String> {
    let output = Command::new("nmcli")
        .env("LC_ALL", "C")
        .args(args)
        .output()
        .map_err(|error| format!("NetworkManagerを使用できません: {error}"))?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_owned());
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

fn fields(line: &str) -> Vec<String> {
    let mut result = vec![String::new()];
    let mut chars = line.chars();
    while let Some(ch) = chars.next() {
        if ch == ':' {
            result.push(String::new());
        } else {
            let ch = if ch == '\\' {
                chars.next().unwrap_or(ch)
            } else {
                ch
            };
            result.last_mut().unwrap().push(ch);
        }
    }
    result
}

fn saved_ssids() -> HashSet<String> {
    let profiles = nmcli(&["-t", "-f", "UUID,TYPE", "connection", "show"]).unwrap_or_default();
    profiles
        .lines()
        .map(fields)
        .filter_map(|row| {
            let [id, kind] = row.as_slice() else {
                return None;
            };
            if !matches!(kind.as_str(), "802-11-wireless" | "wifi") {
                return None;
            }
            let value = nmcli(&[
                "-g",
                "802-11-wireless.ssid",
                "connection",
                "show",
                "uuid",
                id,
            ])
            .ok()?;
            fields(value.trim_end_matches(['\r', '\n']))
                .into_iter()
                .next()
                .filter(|ssid| !ssid.is_empty())
        })
        .collect()
}

fn networks(rescan: &str) -> Result<Vec<WifiNetwork>, String> {
    let output = nmcli(&[
        "-w",
        "10",
        "-t",
        "-f",
        "IN-USE,BSSID,SSID,SIGNAL,SECURITY",
        "device",
        "wifi",
        "list",
        "--rescan",
        rescan,
    ])?;
    let saved = saved_ssids();
    let mut by_name = BTreeMap::<String, WifiNetwork>::new();
    for line in output.lines() {
        let row = fields(line);
        let [active, bssid, name, signal, security] = row.as_slice() else {
            continue;
        };
        if name.is_empty() {
            continue;
        }
        let connected = active == "*";
        let can_connect = matches!(security.as_str(), "" | "--") || saved.contains(name);
        let signal = signal.parse::<u32>().unwrap_or(0).min(100);
        let rank = (connected, can_connect, signal);
        if by_name
            .get(name)
            .is_some_and(|old| (old.connected, old.can_connect, old.signal) >= rank)
        {
            continue;
        }
        by_name.insert(
            name.clone(),
            WifiNetwork {
                id: bssid.clone(),
                name: name.clone(),
                signal,
                connected,
                can_connect,
            },
        );
    }
    let mut list: Vec<_> = by_name.into_values().collect();
    list.sort_by_key(|item| std::cmp::Reverse((item.connected, item.signal)));
    Ok(list)
}

#[tauri::command]
pub async fn get_radio_snapshot() -> Result<RadioSnapshot, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let wifi = match nmcli(&["radio", "wifi"]).ok().as_deref().map(str::trim) {
            Some("enabled") => Some(true),
            Some("disabled") => Some(false),
            _ => None,
        };
        let bluetooth = bluetooth_objects().ok().and_then(|(_, adapters)| {
            adapters
                .values()
                .filter_map(|interfaces| {
                    interfaces
                        .get("org.bluez.Adapter1")?
                        .get("Powered")?
                        .get::<bool>()
                })
                .max()
        });
        Ok(RadioSnapshot { wifi, bluetooth })
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn set_radio_enabled(kind: String, enabled: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        if kind == "wifi" {
            return nmcli(&[
                "-w",
                "8",
                "radio",
                "wifi",
                if enabled { "on" } else { "off" },
            ])
            .map(|_| ());
        }
        if kind != "bluetooth" {
            return Err("無効な無線の種類です".into());
        }
        let (bus, objects) = bluetooth_objects()?;
        let adapters: Vec<_> = objects
            .iter()
            .filter(|(_, interfaces)| interfaces.contains_key("org.bluez.Adapter1"))
            .collect();
        if adapters.is_empty() {
            return Err("Bluetoothアダプターが見つかりません".into());
        }
        let properties = ("org.bluez.Adapter1", "Powered", enabled.to_variant()).to_variant();
        for (path, _) in adapters {
            bus.call_sync(
                Some("org.bluez"),
                path,
                "org.freedesktop.DBus.Properties",
                "Set",
                Some(&properties),
                None,
                gio::DBusCallFlags::NONE,
                3000,
                None::<&gio::Cancellable>,
            )
            .map_err(|error| error.to_string())?;
        }
        Ok(())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn list_wifi_networks() -> Result<Vec<WifiNetwork>, String> {
    tauri::async_runtime::spawn_blocking(|| networks("auto"))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn connect_wifi_network(id: String) -> Result<(), String> {
    let octets: Vec<_> = id.split(':').collect();
    if octets.len() != 6
        || !octets
            .iter()
            .all(|octet| octet.len() == 2 && octet.bytes().all(|ch| ch.is_ascii_hexdigit()))
    {
        return Err("Wi-Fiの識別子が無効です".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let network = networks("no")?
            .into_iter()
            .find(|network| network.id.eq_ignore_ascii_case(&id))
            .ok_or("Wi-Fiが見つかりません")?;
        if network.connected {
            return Ok(());
        }
        if !network.can_connect {
            return Err("Wi-Fi設定で認証情報を入力してください".into());
        }
        nmcli(&["-w", "15", "device", "wifi", "connect", &network.id]).map(|_| ())
    })
    .await
    .map_err(|error| error.to_string())?
}
