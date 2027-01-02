//! Quick settings: wireless, screen brightness and night light. Everything goes through documented interfaces; what
//! Windows does not let a program switch opens the Windows page for it instead.

use crate::dock;
use crate::monitors::{self, wide};
use crate::store::{err, Res, Store};
use crate::system::hands_off;
use serde::Serialize;
use tauri::State;
use windows::core::PCWSTR;
use windows::Devices::Bluetooth::{BluetoothConnectionStatus, BluetoothDevice};
use windows::Devices::Enumeration::DeviceInformation;
use windows::Devices::Radios::{Radio, RadioAccessStatus, RadioKind, RadioState};
use windows::Networking::Connectivity::NetworkInformation;
use windows::Win32::Devices::Display::*;
use windows::Win32::Foundation::{CloseHandle, POINT};
use windows::Win32::Graphics::Gdi::{MonitorFromPoint, MONITOR_DEFAULTTONEAREST};
use windows::Win32::Storage::FileSystem::*;
use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_BINARY};
use windows::Win32::System::IO::DeviceIoControl;

#[derive(Serialize)]
pub struct Wireless {
    on: bool,
    /// The network in use, or the connected devices.
    names: Vec<String>,
}
#[derive(Serialize)]
pub struct Quick {
    wifi: Option<Wireless>,
    bluetooth: Option<Wireless>,
    /// The name of a wired connection.
    wired: Option<String>,
    night: Option<bool>,
    power: crate::power::View,
}

fn radio(kind: RadioKind) -> Option<Radio> {
    let all = Radio::GetRadiosAsync().and_then(|o| o.join()).ok()?;
    // Virtual adapters can add a second one, so prefer a radio that is on.
    let mine: Vec<Radio> = all.into_iter().filter(|r| r.Kind().is_ok_and(|k| k == kind)).collect();
    mine.iter().find(|r| on(r)).or(mine.first()).cloned()
}
fn on(r: &Radio) -> bool {
    r.State().is_ok_and(|s| s == RadioState::On)
}

fn network() -> Option<(String, bool)> {
    let p = NetworkInformation::GetInternetConnectionProfile().ok()?;
    Some((p.ProfileName().ok()?.to_string(), p.IsWlanConnectionProfile().unwrap_or(false)))
}

fn paired() -> Vec<String> {
    let find = || {
        let ask = BluetoothDevice::GetDeviceSelectorFromConnectionStatus(BluetoothConnectionStatus::Connected)?;
        DeviceInformation::FindAllAsyncAqsFilter(&ask)?.join()
    };
    find().map(|l| l.into_iter().filter_map(|d| d.Name().ok().map(|n| n.to_string())).filter(|n| !n.is_empty()).collect()).unwrap_or_default()
}

/// Whether night light is on, from where Windows keeps it. Only read: Windows offers programs no way to switch it.
fn night() -> Option<bool> {
    const AT: &str = r"Software\Microsoft\Windows\CurrentVersion\CloudStore\Store\DefaultAccount\Current\default$windows.data.bluelightreduction.bluelightreductionstate\windows.data.bluelightreduction.bluelightreductionstate";
    let (k, n) = (wide(AT), wide("Data"));
    let mut b = [0u8; 256];
    let mut len = b.len() as u32;
    unsafe { RegGetValueW(HKEY_CURRENT_USER, PCWSTR(k.as_ptr()), PCWSTR(n.as_ptr()), RRF_RT_REG_BINARY, None, Some(b.as_mut_ptr() as *mut _), Some(&mut len)).ok().ok()? };
    lit(&b[..len as usize])
}
/// The value is two bytes longer while it is on, and byte 18 holds the length of what follows.
fn lit(b: &[u8]) -> Option<bool> {
    match b.get(18)? {
        0x15 => Some(true),
        0x13 => Some(false),
        _ => None,
    }
}

#[tauri::command(async)]
pub fn quick_get(store: State<Store>) -> Quick {
    let net = network();
    let of = |kind, names: &dyn Fn() -> Vec<String>| {
        radio(kind).map(|r| {
            let on = on(&r);
            Wireless { on, names: if on { names() } else { vec![] } }
        })
    };
    Quick {
        wifi: of(RadioKind::WiFi, &|| net.iter().filter(|n| n.1).map(|n| n.0.clone()).collect()),
        bluetooth: of(RadioKind::Bluetooth, &paired),
        wired: net.as_ref().filter(|n| !n.1).map(|n| n.0.clone()),
        night: night(),
        power: crate::power::view(&store),
    }
}

/// Switches Wi-Fi or Bluetooth, as the Windows tiles do.
#[tauri::command(async)]
pub fn quick_radio(kind: String, on: bool) -> Res<()> {
    if hands_off(&format!("radio {kind} {on}")) {
        return Ok(());
    }
    let r = radio(if kind == "wifi" { RadioKind::WiFi } else { RadioKind::Bluetooth }).ok_or("This PC has none.")?;
    let asked = Radio::RequestAccessAsync().and_then(|o| o.join()).map_err(err)?;
    let done = asked == RadioAccessStatus::Allowed && r.SetStateAsync(if on { RadioState::On } else { RadioState::Off }).and_then(|o| o.join()).is_ok_and(|s| s == RadioAccessStatus::Allowed);
    if done { Ok(()) } else { Err("Windows does not let apps switch this here. It may be turned off by a key, by flight mode or in privacy settings.".into()) }
}

/// Windows' own pages, by name, so a page cannot open arbitrary addresses.
#[tauri::command(async)]
pub fn windows_page(page: String) -> Res<()> {
    let uri = match page.as_str() {
        "wifi" => "ms-availablenetworks:",
        "network" => "ms-settings:network",
        "bluetooth" => "ms-settings:bluetooth",
        "night" => "ms-settings:nightlight",
        "display" => "ms-settings:display",
        "sound" => "ms-settings:sound",
        "apps" => "ms-settings:appsfeatures",
        "startup" => "ms-settings:startupapps",
        "power" => "ms-settings:powersleep",
        "storage" => "ms-settings:storagesense",
        "microphone" => "ms-settings:privacy-microphone",
        "proxy" => "ms-settings:network-proxy",
        "update" => "ms-settings:windowsupdate",
        "mouse" => "ms-settings:mousetouchpad",
        "keyboard" => "ms-settings:keyboard",
        "language" => "ms-settings:regionlanguage",
        "date" => "ms-settings:dateandtime",
        "defaults" => "ms-settings:defaultapps",
        "printers" => "ms-settings:printers",
        "vpn" => "ms-settings:network-vpn",
        "accounts" => "ms-settings:yourinfo",
        "about" => "ms-settings:about",
        "lock" => "ms-settings:lockscreen",
        "access" => "ms-settings:easeofaccess",
        "bin" => "shell:RecycleBinFolder",
        _ => return Err("unknown page".into()),
    };
    if hands_off(uri) { Ok(()) } else { dock::open_uri(uri) }
}

// Brightness ------------------------------------------------------------------------------------------------

#[derive(Serialize)]
pub struct Screen {
    /// Monitor id, or `panel` for a laptop's own screen.
    id: String,
    name: String,
    /// 0 to 100.
    value: u32,
}

/// Runs `f` for the physical screen behind a monitor. Screens answer over the video cable, which takes a moment.
unsafe fn with_screen<T>(x: i32, y: i32, f: impl FnOnce(windows::Win32::Foundation::HANDLE) -> Option<T>) -> Option<T> {
    let h = MonitorFromPoint(POINT { x, y }, MONITOR_DEFAULTTONEAREST);
    let mut n = 0;
    GetNumberOfPhysicalMonitorsFromHMONITOR(h, &mut n).ok()?;
    let mut all = vec![PHYSICAL_MONITOR::default(); n as usize];
    GetPhysicalMonitorsFromHMONITOR(h, &mut all).ok()?;
    let r = all.first().and_then(|p| f(p.hPhysicalMonitor));
    let _ = DestroyPhysicalMonitors(&all);
    r
}
unsafe fn range(h: windows::Win32::Foundation::HANDLE) -> Option<(u32, u32, u32)> {
    let (mut lo, mut now, mut hi) = (0, 0, 0);
    (GetMonitorBrightness(h, &mut lo, &mut now, &mut hi) != 0 && hi > lo).then_some((lo, now, hi))
}

const QUERY: u32 = 0x23_0498;
const SET: u32 = 0x23_049c;
/// A laptop's built-in screen, through the display driver. The three bytes are: which powers it applies to, on
/// battery, on mains.
unsafe fn panel(set: Option<u32>) -> Option<u32> {
    let path = wide(r"\\.\LCD");
    let h = CreateFileW(PCWSTR(path.as_ptr()), (FILE_GENERIC_READ | FILE_GENERIC_WRITE).0, FILE_SHARE_READ | FILE_SHARE_WRITE, None, OPEN_EXISTING, Default::default(), None).ok()?;
    let mut b = [3u8, 0, 0];
    let mut n = 0;
    let r = match set {
        Some(v) => {
            b = [3, v.min(100) as u8, v.min(100) as u8];
            DeviceIoControl(h, SET, Some(b.as_ptr() as *const _), 3, None, 0, Some(&mut n), None)
        }
        None => DeviceIoControl(h, QUERY, None, 0, Some(b.as_mut_ptr() as *mut _), 3, Some(&mut n), None),
    };
    let _ = CloseHandle(h);
    r.ok()?;
    Some(if b[0] == 1 { b[1] } else { b[2] } as u32)
}

/// Screens whose brightness can be changed. Empty when none answer.
#[tauri::command(async)]
pub fn brightness_get() -> Vec<Screen> {
    let mut out: Vec<Screen> = unsafe { panel(None) }.map(|value| Screen { id: "panel".into(), name: "Built-in screen".into(), value }).into_iter().collect();
    for m in monitors::all() {
        if let Some((lo, now, hi)) = unsafe { with_screen(m.x + 1, m.y + 1, |h| range(h)) } {
            out.push(Screen { id: m.id, name: m.name, value: ((now.saturating_sub(lo)) * 100 + (hi - lo) / 2) / (hi - lo) });
        }
    }
    out
}

#[tauri::command(async)]
pub fn brightness_set(id: String, value: u32) -> Res<()> {
    if hands_off(&format!("brightness {id} {value}")) {
        return Ok(());
    }
    let value = value.min(100);
    let done = unsafe {
        if id == "panel" {
            panel(Some(value)).is_some()
        } else {
            let m = monitors::all().into_iter().find(|m| m.id == id).ok_or("That display is not connected.")?;
            with_screen(m.x + 1, m.y + 1, |h| range(h).filter(|(lo, _, hi)| SetMonitorBrightness(h, lo + (hi - lo) * value / 100) != 0)).is_some()
        }
    };
    if done { Ok(()) } else { Err("The display did not accept the change.".into()) }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn night_light_state_is_read() {
        let mut b = vec![0u8; 43];
        b[18] = 0x15;
        assert_eq!(lit(&b), Some(true));
        b[18] = 0x13;
        assert_eq!(lit(&b), Some(false));
        b[18] = 7;
        assert_eq!(lit(&b), None);
        assert_eq!(lit(&[]), None);
    }

    /// Reads the real hardware. Brightness is only set to what it already is.
    #[test]
    #[ignore]
    fn real_hardware() {
        let t = std::time::Instant::now();
        println!("night {:?}", night());
        for k in [RadioKind::WiFi, RadioKind::Bluetooth] {
            println!("{k:?} {:?}", radio(k).map(|r| on(&r)));
        }
        println!("access {:?}", Radio::RequestAccessAsync().unwrap().join());
        println!("network found {:?}, bluetooth devices {}", network().map(|n| n.1), paired().len());
        println!("{:?}", t.elapsed());
        let all = brightness_get();
        println!("screens {:?} {:?}", all.iter().map(|s| s.value).collect::<Vec<_>>(), t.elapsed());
        for s in &all {
            brightness_set(s.id.clone(), s.value).unwrap();
        }
        println!("{:?}", brightness_get().iter().map(|s| s.value).collect::<Vec<_>>());
    }
}
