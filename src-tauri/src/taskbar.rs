//! Hiding the Windows taskbar while AURA runs. It is never left hidden: quitting brings it back, and because a crash
//! gives no chance to do that, a second small process waits for AURA to end and does it then.

use crate::shell;
use crate::store::{Res, Store};
use crate::surfaces::HIDDEN;
use crate::system::{self, hands_off, set_taskbar_autohide};
use parking_lot::Mutex;
use std::os::windows::process::CommandExt;
use std::process::{Child, Command};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Manager};
use windows::Win32::Foundation::{CloseHandle, HWND};
use windows::Win32::System::Threading::{OpenProcess, WaitForSingleObject, DETACHED_PROCESS, INFINITE, PROCESS_SYNCHRONIZE};
use windows::Win32::UI::WindowsAndMessaging::{IsWindowVisible, ShowWindowAsync, SW_HIDE, SW_SHOWNA};

static WANTED: AtomicBool = AtomicBool::new(false);
static GUARD: Mutex<Option<Child>> = Mutex::new(None);
const ARG: &str = "--taskbar-guard";

/// The taskbar of every display.
fn bars() -> Vec<HWND> {
    shell::top_windows().into_iter().filter(|h| matches!(shell::class_of(*h).as_str(), "Shell_TrayWnd" | "Shell_SecondaryTrayWnd")).collect()
}

fn show(on: bool) {
    if system::testing() {
        return;
    }
    for h in bars() {
        unsafe {
            if IsWindowVisible(h).as_bool() != on {
                let _ = ShowWindowAsync(h, if on { SW_SHOWNA } else { SW_HIDE });
            }
        }
    }
}

/// Makes the taskbar match the settings. Without the dock there would be nothing left at the bottom, so then it stays.
pub fn sync(app: &AppHandle) -> Res<()> {
    let store = app.state::<Store>();
    let hide = store.flag("/general/hideTaskbar") && store.flag("/dock/enabled") && !HIDDEN.load(Ordering::Relaxed);
    let auto = store.flag("/general/autoHideTaskbar");
    if hide == WANTED.load(Ordering::Relaxed) && !hide && !auto && store.backup("taskbar-state").is_none() {
        return Ok(());
    }
    WANTED.store(hide, Ordering::Relaxed);
    if hands_off(&format!("taskbar hide {hide} auto {auto}")) {
        return Ok(());
    }
    // Auto-hide as well, or Windows would keep the empty strip reserved.
    set_taskbar_autohide(&store, hide || auto)?;
    if hide {
        // What it goes back to if AURA ends without a word.
        let after = if auto { system::taskbar_state() } else { store.backup("taskbar-state").and_then(|s| s.parse().ok()).unwrap_or(0) };
        guard(after);
    }
    show(!hide);
    if !hide {
        unguard();
    }
    Ok(())
}

/// Explorer brings the taskbar back by itself now and then, such as after it restarts.
pub fn keep() {
    if WANTED.load(Ordering::Relaxed) {
        show(false);
    }
}

/// Puts it back when AURA ends. The choice itself is kept for the next start.
pub fn release(store: &Store) -> Res<()> {
    let hidden = WANTED.swap(false, Ordering::Relaxed);
    if hidden && !store.flag("/general/autoHideTaskbar") {
        set_taskbar_autohide(store, false)?;
    }
    if hidden {
        show(true);
    }
    Ok(())
}

/// For the uninstaller and "restore Windows", which may run when nothing says it was hidden.
pub fn restore() {
    WANTED.store(false, Ordering::Relaxed);
    show(true);
}

fn guard(after: u32) {
    unguard();
    let Ok(exe) = std::env::current_exe() else { return };
    let me = std::process::id().to_string();
    match Command::new(exe).args([ARG, &me, &after.to_string()]).creation_flags(DETACHED_PROCESS.0).spawn() {
        Ok(c) => *GUARD.lock() = Some(c),
        Err(e) => eprintln!("[taskbar] {e}"),
    }
}

fn unguard() {
    if let Some(mut c) = GUARD.lock().take() {
        let _ = c.kill();
        let _ = c.wait();
    }
}

/// Runs as the second process. True when this start was one, and is now finished.
pub fn guarding() -> bool {
    let a: Vec<String> = std::env::args().collect();
    let (pid, after) = match &a[..] {
        [_, arg, pid, after] if arg == ARG => (pid.parse(), after.parse().ok()),
        [_, arg, pid] if arg == crate::cursor::ARG => (pid.parse(), None),
        _ => return false,
    };
    let Ok(pid) = pid else { return false };
    unsafe {
        if let Ok(h) = OpenProcess(PROCESS_SYNCHRONIZE, false, pid) {
            WaitForSingleObject(h, INFINITE);
            let _ = CloseHandle(h);
        }
    }
    match after {
        Some(s) => {
            system::set_taskbar_state(s);
            show(true);
        }
        None => crate::cursor::restore(),
    }
    true
}
