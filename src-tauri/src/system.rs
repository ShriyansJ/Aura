//! Windows settings AURA changes (always backed up first), plus live system readings.

use crate::monitors::wide;
use crate::store::{err, Res, Store};
use parking_lot::Mutex;
use serde::Serialize;
use tauri::{AppHandle, Manager};
use windows::core::PCWSTR;
use windows::Win32::Foundation::{ERROR_FILE_NOT_FOUND, FILETIME, LPARAM};
use windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
use windows::Win32::System::Registry::*;
use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
use windows::Win32::System::Threading::GetSystemTimes;
use windows::Win32::UI::Shell::{SHAppBarMessage, ABM_GETSTATE, ABM_SETSTATE, ABS_AUTOHIDE, APPBARDATA};

/// Whether this is an unseen test, which must leave the PC it runs on alone.
pub fn testing() -> bool {
    cfg!(debug_assertions) && std::env::var_os("AURA_HANDS_OFF").is_some()
}
/// True in an unseen test, after noting what would have been done to the PC.
pub fn hands_off(what: &str) -> bool {
    let t = testing();
    if t {
        HELD.lock().push(what.into());
    }
    t
}
static HELD: Mutex<Vec<String>> = Mutex::new(vec![]);
/// What a test was kept from doing since the last time it asked. Always empty outside tests.
#[tauri::command]
pub fn held_back() -> Vec<String> {
    std::mem::take(&mut HELD.lock())
}

const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";

pub fn reg_read(key: &str, name: &str) -> Option<String> {
    let (k, n) = (wide(key), wide(name));
    let mut buf = [0u16; 1024];
    let mut len = size_of_val(&buf) as u32;
    unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            PCWSTR(k.as_ptr()),
            PCWSTR(n.as_ptr()),
            RRF_RT_REG_SZ,
            None,
            Some(buf.as_mut_ptr() as *mut _),
            Some(&mut len),
        )
        .ok()
        .ok()?;
    }
    Some(crate::monitors::unwide(&buf))
}

/// Text Windows keeps about the PC itself.
pub fn machine_text(key: &str, name: &str) -> Option<String> {
    let (k, n, mut buf) = (wide(key), wide(name), [0u16; 256]);
    let mut len = size_of_val(&buf) as u32;
    unsafe { RegGetValueW(HKEY_LOCAL_MACHINE, PCWSTR(k.as_ptr()), PCWSTR(n.as_ptr()), RRF_RT_REG_SZ, None, Some(buf.as_mut_ptr() as *mut _), Some(&mut len)) }.ok().ok()?;
    Some(crate::monitors::unwide(&buf))
}

pub fn set_startup(on: bool) -> Res<()> {
    let (k, n) = (wide(RUN), wide("AURA"));
    unsafe {
        if on {
            let exe = std::env::current_exe().map_err(err)?;
            let v = wide(&format!("\"{}\" --autostart", exe.display()));
            RegSetKeyValueW(
                HKEY_CURRENT_USER,
                PCWSTR(k.as_ptr()),
                PCWSTR(n.as_ptr()),
                REG_SZ.0,
                Some(v.as_ptr() as *const _),
                (v.len() * 2) as u32,
            )
            .ok()
            .map_err(err)
        } else {
            match RegDeleteKeyValueW(HKEY_CURRENT_USER, PCWSTR(k.as_ptr()), PCWSTR(n.as_ptr())) {
                e if e.is_ok() || e == ERROR_FILE_NOT_FOUND => Ok(()),
                e => e.ok().map_err(err),
            }
        }
    }
}

fn appbar() -> APPBARDATA {
    APPBARDATA { cbSize: size_of::<APPBARDATA>() as u32, ..Default::default() }
}

pub fn taskbar_state() -> u32 {
    unsafe { SHAppBarMessage(ABM_GETSTATE, &mut appbar()) as u32 }
}

pub fn set_taskbar_state(to: u32) {
    let mut d = appbar();
    d.lParam = LPARAM(to as isize);
    unsafe { SHAppBarMessage(ABM_SETSTATE, &mut d) };
}

/// Uses the taskbar's own auto-hide option. Nothing is hidden outright, so it stays reachable if AURA stops.
pub fn set_taskbar_autohide(store: &Store, on: bool) -> Res<()> {
    if on {
        let now = taskbar_state();
        store.backup_once("taskbar-state", &now.to_string())?;
        set_taskbar_state(now | ABS_AUTOHIDE);
    } else if let Some(old) = store.backup("taskbar-state").and_then(|s| s.parse().ok()) {
        set_taskbar_state(old);
        store.backup_clear("taskbar-state");
    }
    Ok(())
}

/// Ends what only makes sense while AURA runs: a hidden taskbar, a recording, a website block and a raised power plan.
pub fn closing(app: &AppHandle) {
    app.state::<crate::record::Recorder>().finish();
    let store = app.state::<Store>();
    crate::cursor::release();
    crate::video_wallpaper::close_all(app);
    for r in [crate::taskbar::release(&store), crate::blocker::release(&store), crate::power::release(&store)] {
        if let Err(e) = r {
            eprintln!("[closing] {e}");
        }
    }
}

/// Undoes every Windows change AURA made. Run by the uninstaller and by the button in settings.
pub fn restore_all(app: &AppHandle) -> Res<()> {
    let store = app.state::<Store>();
    crate::taskbar::restore();
    crate::cursor::restore();
    let results = [
        set_taskbar_autohide(&store, false),
        crate::power::release(&store),
        crate::blocker::release(&store),
        set_startup(false),
        crate::wallpaper::restore(app),
    ];
    results.into_iter().collect::<Result<Vec<_>, _>>().map(|_| ())
}

#[derive(Serialize)]
pub struct Stats {
    cpu: f64,
    mem_used: u64,
    mem_total: u64,
    disk_used: u64,
    disk_total: u64,
    /// 0 to 100, or null on a desktop without a battery.
    battery: Option<u8>,
    charging: bool,
}

static LAST_CPU: Mutex<(u64, u64)> = Mutex::new((0, 0));

/// Only called by visible widgets, so there is no background sampling.
#[tauri::command(async)]
pub fn system_stats() -> Stats {
    let t = |f: FILETIME| (f.dwHighDateTime as u64) << 32 | f.dwLowDateTime as u64;
    unsafe {
        let (mut i, mut k, mut u) = Default::default();
        let _ = GetSystemTimes(Some(&mut i), Some(&mut k), Some(&mut u));
        // Kernel time already includes idle time.
        let (idle, total) = (t(i), t(k) + t(u));
        let cpu = {
            let mut l = LAST_CPU.lock();
            let (di, dt) = (idle.saturating_sub(l.0), total.saturating_sub(l.1));
            *l = (idle, total);
            if dt == 0 { 0.0 } else { (1.0 - di as f64 / dt as f64).clamp(0.0, 1.0) * 100.0 }
        };
        let mut mem = MEMORYSTATUSEX { dwLength: size_of::<MEMORYSTATUSEX>() as u32, ..Default::default() };
        let _ = GlobalMemoryStatusEx(&mut mem);
        let (mut total_disk, mut free) = (0, 0);
        let drive = wide(&format!("{}\\", std::env::var("SystemDrive").unwrap_or("C:".into())));
        let _ = GetDiskFreeSpaceExW(PCWSTR(drive.as_ptr()), None, Some(&mut total_disk), Some(&mut free));
        let mut p = SYSTEM_POWER_STATUS::default();
        let _ = GetSystemPowerStatus(&mut p);
        let has_battery = p.BatteryFlag & 128 == 0 && p.BatteryLifePercent <= 100;
        Stats {
            cpu,
            mem_used: mem.ullTotalPhys - mem.ullAvailPhys,
            mem_total: mem.ullTotalPhys,
            disk_used: total_disk - free,
            disk_total: total_disk,
            battery: has_battery.then_some(p.BatteryLifePercent),
            charging: p.ACLineStatus == 1,
        }
    }
}
