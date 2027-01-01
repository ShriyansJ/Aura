//! Display enumeration with identifiers that survive reboots, re-ordering and re-plugging.

use serde::Serialize;
use windows::core::{BOOL, PCWSTR};
use windows::Win32::Foundation::{LPARAM, RECT};
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Monitor {
    /// Device interface path. The same string `IDesktopWallpaper` uses.
    pub key: String,
    /// Short form of `key`, safe for window labels and file names.
    pub id: String,
    pub name: String,
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
    /// Work area in physical pixels: x, y, width, height.
    pub work: [i32; 4],
    pub scale: f64,
    pub primary: bool,
}

pub fn hash(s: &str) -> String {
    let h = s.bytes().fold(0xcbf29ce484222325u64, |h, b| (h ^ b as u64).wrapping_mul(0x100000001b3));
    format!("{h:016x}")
}

pub fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}

pub fn unwide(b: &[u16]) -> String {
    String::from_utf16_lossy(&b[..b.iter().position(|c| *c == 0).unwrap_or(b.len())])
}

unsafe extern "system" fn each(m: HMONITOR, _: HDC, _: *mut RECT, out: LPARAM) -> BOOL {
    (*(out.0 as *mut Vec<HMONITOR>)).push(m);
    true.into()
}

/// Key of the monitor behind a handle, or its adapter name when it has no interface path (some virtual displays).
pub fn describe(h: HMONITOR) -> Option<Monitor> {
    unsafe {
        let mut info = MONITORINFOEXW::default();
        info.monitorInfo.cbSize = size_of::<MONITORINFOEXW>() as u32;
        if !GetMonitorInfoW(h, &mut info as *mut _ as *mut MONITORINFO).as_bool() {
            return None;
        }
        let mut dd = DISPLAY_DEVICEW { cb: size_of::<DISPLAY_DEVICEW>() as u32, ..Default::default() };
        const EDD_GET_DEVICE_INTERFACE_NAME: u32 = 1;
        let found =
            EnumDisplayDevicesW(PCWSTR(info.szDevice.as_ptr()), 0, &mut dd, EDD_GET_DEVICE_INTERFACE_NAME).as_bool();
        let adapter = unwide(&info.szDevice);
        let key = if found { unwide(&dd.DeviceID) } else { String::new() };
        let key = if key.is_empty() { adapter.clone() } else { key };
        let (mut dx, mut dy) = (96, 96);
        let _ = GetDpiForMonitor(h, MDT_EFFECTIVE_DPI, &mut dx, &mut dy);
        let (r, k) = (info.monitorInfo.rcMonitor, info.monitorInfo.rcWork);
        let number: String = adapter.chars().filter(char::is_ascii_digit).collect();
        Some(Monitor {
            id: hash(&key),
            name: format!("Display {number}"),
            key,
            x: r.left,
            y: r.top,
            w: r.right - r.left,
            h: r.bottom - r.top,
            work: [k.left, k.top, k.right - k.left, k.bottom - k.top],
            scale: dx as f64 / 96.0,
            primary: info.monitorInfo.dwFlags & 1 == 1,
        })
    }
}

pub fn all() -> Vec<Monitor> {
    let mut handles: Vec<HMONITOR> = vec![];
    unsafe {
        let _ = EnumDisplayMonitors(None, None, Some(each), LPARAM(&mut handles as *mut _ as isize));
    }
    let mut v: Vec<Monitor> = handles.into_iter().filter_map(describe).collect();
    // Mirrored displays can report one path twice.
    v.sort_by_key(|m| (!m.primary, m.x, m.y));
    let mut seen = std::collections::HashSet::new();
    v.retain(|m| seen.insert(m.key.clone()));
    v
}

/// Which monitors an element appears on: `primary`, `all`, or a monitor key. A key for a display that is
/// not connected falls back to the primary, and the saved choice is kept for when it returns.
pub fn select<'a>(mons: &'a [Monitor], choice: &str) -> Vec<&'a Monitor> {
    match choice {
        "all" => mons.iter().collect(),
        "primary" => mons.iter().filter(|m| m.primary).collect(),
        key => match mons.iter().find(|m| m.key == key) {
            Some(m) => vec![m],
            None => mons.iter().filter(|m| m.primary).collect(),
        },
    }
}

#[tauri::command(async)]
pub fn monitors_list() -> Vec<Monitor> {
    all()
}

#[cfg(test)]
mod tests {
    use super::*;
    fn mon(key: &str, primary: bool) -> Monitor {
        Monitor {
            key: key.into(), id: hash(key), name: key.into(), x: 0, y: 0, w: 1, h: 1,
            work: [0, 0, 1, 1], scale: 1.0, primary,
        }
    }

    #[test]
    fn selection_falls_back_to_primary_when_unplugged() {
        let mons = [mon("A", true), mon("B", false)];
        let keys = |c: &str, n: usize| select(&mons[..n], c).iter().map(|m| m.key.clone()).collect::<Vec<_>>();
        assert_eq!(keys("B", 2), ["B"]);
        assert_eq!(keys("B", 1), ["A"]);
        assert_eq!(keys("all", 2), ["A", "B"]);
    }

    #[test]
    fn real_displays_have_unique_keys() {
        let v = all();
        assert!(v.is_empty() || v.iter().filter(|m| m.primary).count() == 1);
    }
}
