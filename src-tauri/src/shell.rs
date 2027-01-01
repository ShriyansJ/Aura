//! Listens to Windows: display changes, foreground and fullscreen changes, the running application list,
//! and Explorer restarts. Everything here is event-driven.

use crate::dock;
use crate::monitors;
use crate::surfaces::{Engine, Job};
use parking_lot::Mutex;
use serde::Serialize;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::OnceLock;
use tauri::{AppHandle, Emitter, Manager};
use windows::core::{w, BOOL};
use windows::Win32::Foundation::*;
use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS};
use windows::Win32::Graphics::Gdi::{MonitorFromWindow, MONITOR_DEFAULTTONEAREST};
use windows::Win32::UI::Accessibility::{SetWinEventHook, UnhookWinEvent, HWINEVENTHOOK};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VIRTUAL_KEY,
};
use windows::Win32::UI::WindowsAndMessaging::*;

static APP: OnceLock<AppHandle> = OnceLock::new();
static TASKBAR_CREATED: AtomicU32 = AtomicU32::new(0);
static STATE: Mutex<ShellState> = Mutex::new(ShellState { fullscreen: None, covered: vec![] });
/// Location events are only watched for the foreground process: system-wide they fire on every mouse move.
static MOVE_HOOK: Mutex<(u32, isize)> = Mutex::new((0, 0));

const TIMER_SCAN: usize = 1;
const TIMER_DISPLAY: usize = 2;
/// Posted to the listener when keys or clipboard settings change, because both belong to its thread.
const WM_SYNC: u32 = WM_APP + 1;
const WM_RESCAN: u32 = WM_APP + 2;

#[derive(Serialize, Clone, Default, PartialEq, Debug)]
pub struct ShellState {
    /// Id of the monitor showing a fullscreen app.
    pub fullscreen: Option<String>,
    /// Ids of monitors whose desktop is hidden by a maximised or fullscreen window.
    pub covered: Vec<String>,
}

pub fn start(app: AppHandle) {
    let _ = APP.set(app);
    std::thread::spawn(|| unsafe { listen() });
}

static LISTENER: Mutex<isize> = Mutex::new(0);

pub fn listener() -> Option<HWND> {
    Some(*LISTENER.lock()).filter(|h| *h != 0).map(|h| HWND(h as *mut _))
}

pub fn sync() {
    unsafe {
        let _ = PostMessageW(listener(), WM_SYNC, WPARAM(0), LPARAM(0));
    }
}

/// Looks again at which windows cover the desktop, once things settle.
pub fn rescan() {
    unsafe {
        let _ = PostMessageW(listener(), WM_RESCAN, WPARAM(0), LPARAM(0));
    }
}

fn apply(hwnd: HWND) {
    if let Some(app) = APP.get() {
        crate::tools::register(app, hwnd, STATE.lock().fullscreen.is_some());
        crate::clipboard::listen(hwnd, crate::clipboard::wanted(&app.state::<crate::store::Store>()));
    }
}

unsafe fn listen() {
    let class = w!("AuraShellListener");
    let wc = WNDCLASSW { lpfnWndProc: Some(wndproc), lpszClassName: class, ..Default::default() };
    RegisterClassW(&wc);
    TASKBAR_CREATED.store(RegisterWindowMessageW(w!("TaskbarCreated")), Ordering::Relaxed);
    // A hidden top-level window, because message-only windows do not receive broadcasts.
    let Ok(hwnd) =
        CreateWindowExW(WS_EX_TOOLWINDOW, class, w!(""), WS_POPUP, 0, 0, 0, 0, None, None, None, None)
    else {
        return;
    };
    *LISTENER.lock() = hwnd.0 as isize;
    for (lo, hi) in [
        (EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND),
        (EVENT_SYSTEM_MINIMIZESTART, EVENT_SYSTEM_MINIMIZEEND),
        (EVENT_OBJECT_DESTROY, EVENT_OBJECT_HIDE),
        (EVENT_OBJECT_CLOAKED, EVENT_OBJECT_UNCLOAKED),
    ] {
        SetWinEventHook(lo, hi, None, Some(on_event), 0, 0, WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS);
    }
    SetTimer(Some(hwnd), TIMER_SCAN, 50, None);
    apply(hwnd);
    let mut msg = MSG::default();
    while GetMessageW(&mut msg, None, 0, 0).as_bool() {
        DispatchMessageW(&msg);
    }
}

unsafe extern "system" fn wndproc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    match msg {
        WM_TIMER => {
            let _ = KillTimer(Some(hwnd), wp.0);
            match wp.0 {
                TIMER_SCAN => scan(),
                _ => {
                    if let Some(app) = APP.get() {
                        app.state::<Engine>().request(Job::Reconcile);
                        crate::wallpaper::apply_async(app);
                    }
                }
            }
            return LRESULT(0);
        }
        WM_SYNC => {
            apply(hwnd);
            return LRESULT(0);
        }
        WM_RESCAN => {
            SetTimer(Some(hwnd), TIMER_SCAN, 120, None);
            return LRESULT(0);
        }
        WM_HOTKEY => {
            if let Some(app) = APP.get() {
                crate::tools::pressed(app, wp.0);
            }
            return LRESULT(0);
        }
        WM_CLIPBOARDUPDATE => {
            crate::clipboard::changed();
            return LRESULT(0);
        }
        // Signing out or shutting down: nothing AURA changed for the moment may outlive it.
        WM_ENDSESSION if wp.0 != 0 => {
            if let Some(app) = APP.get() {
                crate::system::closing(app);
            }
            return LRESULT(0);
        }
        // Displays settle over several messages, so wait until they stop.
        WM_DISPLAYCHANGE | WM_DPICHANGED => {
            SetTimer(Some(hwnd), TIMER_DISPLAY, 600, None);
        }
        WM_SETTINGCHANGE if wp.0 == SPI_SETWORKAREA.0 as usize => {
            SetTimer(Some(hwnd), TIMER_DISPLAY, 600, None);
        }
        m if m != 0 && m == TASKBAR_CREATED.load(Ordering::Relaxed) => {
            if let Some(app) = APP.get() {
                app.state::<Engine>().request(Job::Rebuild);
                // Explorer started again with a new taskbar that knows nothing of this.
                if let Err(e) = crate::taskbar::sync(app) {
                    eprintln!("[taskbar] {e}");
                }
            }
        }
        _ => {}
    }
    DefWindowProcW(hwnd, msg, wp, lp)
}

unsafe extern "system" fn on_event(_: HWINEVENTHOOK, event: u32, hwnd: HWND, object: i32, child: i32, _: u32, _: u32) {
    if object != OBJID_WINDOW.0 || child != 0 || hwnd.is_invalid() {
        return;
    }
    // Only top-level windows matter. A destroyed window has no ancestor to check.
    if event != EVENT_SYSTEM_FOREGROUND && event != EVENT_OBJECT_DESTROY && GetAncestor(hwnd, GA_ROOT) != hwnd {
        return;
    }
    if event == EVENT_OBJECT_DESTROY && !dock::is_known_window(hwnd) {
        return;
    }
    if event == EVENT_SYSTEM_FOREGROUND {
        follow(hwnd);
    }
    let listener = HWND(*LISTENER.lock() as *mut _);
    SetTimer(Some(listener), TIMER_SCAN, 120, None);
}

unsafe fn follow(hwnd: HWND) {
    let mut pid = 0;
    GetWindowThreadProcessId(hwnd, Some(&mut pid));
    let mut hook = MOVE_HOOK.lock();
    if pid == 0 || hook.0 == pid {
        return;
    }
    if hook.1 != 0 {
        let _ = UnhookWinEvent(HWINEVENTHOOK(hook.1 as *mut _));
    }
    let h = SetWinEventHook(
        EVENT_OBJECT_LOCATIONCHANGE,
        EVENT_OBJECT_LOCATIONCHANGE,
        None,
        Some(on_event),
        pid,
        0,
        WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS,
    );
    *hook = (pid, h.0 as isize);
}

pub fn class_of(hwnd: HWND) -> String {
    let mut b = [0u16; 128];
    let n = unsafe { GetClassNameW(hwnd, &mut b) };
    String::from_utf16_lossy(&b[..n.max(0) as usize])
}

pub unsafe fn cloaked(hwnd: HWND) -> bool {
    let mut c = 0u32;
    DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, &mut c as *mut _ as *mut _, 4).is_ok() && c != 0
}

fn is_shell(class: &str) -> bool {
    matches!(
        class,
        "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd" | "XamlExplorerHostIslandWindow"
            | "Windows.UI.Core.CoreWindow" | "ForegroundStaging" | "TopLevelWindowForOverflowXamlIsland"
    )
}

unsafe extern "system" fn each(hwnd: HWND, out: LPARAM) -> BOOL {
    (*(out.0 as *mut Vec<HWND>)).push(hwnd);
    true.into()
}

pub fn top_windows() -> Vec<HWND> {
    let mut v: Vec<HWND> = Vec::with_capacity(256);
    unsafe {
        let _ = EnumWindows(Some(each), LPARAM(&mut v as *mut _ as isize));
    }
    v
}

fn compute() -> ShellState {
    let mons = monitors::all();
    let me = std::process::id();
    let mut st = ShellState::default();
    unsafe {
        let fg = GetForegroundWindow();
        for h in top_windows() {
            if !IsWindowVisible(h).as_bool() || IsIconic(h).as_bool() || cloaked(h) {
                continue;
            }
            let ex = GetWindowLongPtrW(h, GWL_EXSTYLE) as u32;
            if ex & (WS_EX_TRANSPARENT.0 | WS_EX_NOACTIVATE.0 | WS_EX_TOOLWINDOW.0) != 0 && h != fg {
                continue; // Other programs' overlays.
            }
            let mut pid = 0;
            GetWindowThreadProcessId(h, Some(&mut pid));
            // AURA's own windows count once maximised. Its surfaces never are.
            let mine = pid == me;
            if is_shell(&class_of(h)) || (mine && !IsZoomed(h).as_bool()) {
                continue;
            }
            let Some(m) = monitors::describe(MonitorFromWindow(h, MONITOR_DEFAULTTONEAREST)) else { continue };
            let mut r = RECT::default();
            if DwmGetWindowAttribute(h, DWMWA_EXTENDED_FRAME_BOUNDS, &mut r as *mut _ as *mut _, 16).is_err() {
                continue;
            }
            let fills = r.left <= m.x && r.top <= m.y && r.right >= m.x + m.w && r.bottom >= m.y + m.h;
            let zoomed = IsZoomed(h).as_bool();
            if !(fills || zoomed) || !mons.iter().any(|x| x.id == m.id) {
                continue;
            }
            // With an auto-hidden taskbar a maximised window also fills the screen, but keeps its caption.
            let caption = GetWindowLongPtrW(h, GWL_STYLE) as u32 & WS_CAPTION.0 == WS_CAPTION.0;
            if fills && h == fg && !mine && !(zoomed && caption) {
                st.fullscreen = Some(m.id.clone());
            }
            if !st.covered.contains(&m.id) {
                st.covered.push(m.id);
            }
        }
    }
    st.covered.sort();
    st
}

fn scan() {
    let Some(app) = APP.get() else { return };
    crate::taskbar::keep();
    let next = compute();
    let mut game = false;
    let changed = {
        let mut s = STATE.lock();
        let c = *s != next;
        game |= s.fullscreen.is_some() != next.fullscreen.is_some();
        *s = next.clone();
        c
    };
    if changed {
        let _ = app.emit("shell:state", &next);
        crate::video_wallpaper::pace(app);
    }
    if game {
        sync();
        crate::power::sync(app);
    }
    dock::scan(app);
}

#[tauri::command]
pub fn shell_state() -> ShellState {
    STATE.lock().clone()
}

/// Windows only lets the process that received the last input change the foreground window. Clicks on our
/// surfaces go to the WebView2 process, so tap an unassigned key first to qualify.
pub fn bring_to_front(hwnd: HWND) {
    unsafe {
        if IsIconic(hwnd).as_bool() {
            let _ = ShowWindowAsync(hwnd, SW_RESTORE);
        }
        let key = |flags| INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: VIRTUAL_KEY(0xE8), dwFlags: flags, ..Default::default() } },
        };
        SendInput(&[key(Default::default()), key(KEYEVENTF_KEYUP)], size_of::<INPUT>() as i32);
        let _ = SetForegroundWindow(hwnd);
    }
}

/// Seconds since the last keyboard or mouse input anywhere.
#[tauri::command]
pub fn idle_seconds() -> u32 {
    use windows::Win32::System::SystemInformation::GetTickCount;
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
    unsafe {
        let mut i = LASTINPUTINFO { cbSize: size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
        if !GetLastInputInfo(&mut i).as_bool() {
            return 0;
        }
        GetTickCount().wrapping_sub(i.dwTime) / 1000
    }
}

