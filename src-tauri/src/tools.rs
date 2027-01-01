//! The tools: ordinary windows opened on request (boards, canvas, search...), and the keys that open them.

use crate::shell;
use crate::store::{err, Res, Store};
use crate::surfaces;
use parking_lot::Mutex;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use windows::Win32::Foundation::HWND;
use windows::Win32::UI::Input::KeyboardAndMouse::*;

pub struct Tool {
    pub id: &'static str,
    pub title: &'static str,
    size: (f64, f64),
    min: (f64, f64),
}
const fn tool(id: &'static str, title: &'static str, size: (f64, f64), min: (f64, f64)) -> Tool {
    Tool { id, title, size, min }
}
pub const TOOLS: [Tool; 11] = [
    tool("search", "Search files", (860.0, 600.0), (620.0, 420.0)),
    tool("clipboard", "Clipboard", (440.0, 620.0), (340.0, 360.0)),
    tool("boards", "Mood boards", (1120.0, 760.0), (680.0, 480.0)),
    tool("canvas", "Canvas", (1180.0, 780.0), (720.0, 480.0)),
    tool("images", "Image tools", (980.0, 700.0), (680.0, 500.0)),
    tool("planner", "Planner", (1180.0, 740.0), (820.0, 520.0)),
    tool("quick", "Quick settings", (420.0, 700.0), (360.0, 420.0)),
    tool("storage", "Storage", (1060.0, 720.0), (760.0, 520.0)),
    tool("apps", "Apps", (900.0, 680.0), (640.0, 440.0)),
    tool("record", "Screen recorder", (760.0, 600.0), (560.0, 440.0)),
    tool("block", "Website blocking", (760.0, 640.0), (560.0, 460.0)),
];

/// Creates one of AURA's ordinary windows, or brings it to the front.
pub fn window(app: &AppHandle, label: &str, title: &str, size: (f64, f64), min: (f64, f64), boot: Value) -> Res<Option<WebviewWindow>> {
    if let Some(w) = app.get_webview_window(label) {
        let _ = w.unminimize();
        let _ = w.show();
        if let Ok(h) = w.hwnd() {
            shell::bring_to_front(h);
        }
        return Ok(None);
    }
    let w = WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into()))
        .title(title)
        .decorations(false)
        .shadow(true)
        .inner_size(size.0, size.1)
        .min_inner_size(min.0, min.1)
        .center()
        // Pages take dropped pictures themselves, including ones dragged from a browser.
        .disable_drag_drop_handler()
        .additional_browser_args(&surfaces::browser_args())
        .initialization_script(format!("window.__AURA__ = {boot};"))
        .build()
        .map_err(err)?;
    // The window hooks skip AURA's own process, so its windows say themselves when one may be covering the desktop.
    w.on_window_event(|e| {
        if let WindowEvent::Resized(_) | WindowEvent::Moved(_) | WindowEvent::Destroyed = e {
            shell::rescan();
        }
    });
    Ok(Some(w))
}

pub fn open(app: &AppHandle, id: &str, arg: Option<Value>) -> Res<()> {
    let t = TOOLS.iter().find(|t| t.id == id).ok_or("unknown tool")?;
    let label = format!("app-{id}");
    let Some(w) = window(app, &label, &format!("AURA {}", t.title), t.size, t.min, json!({ "surface": "app", "app": id, "arg": arg }))? else {
        return app.emit_to(label, "app:arg", arg).map_err(err);
    };
    let key = format!("window-{id}");
    let store = app.state::<Store>();
    if let Some(s) = store.records("window")?.into_iter().find(|r| r["id"] == key.as_str()) {
        let n = |k: &str| s[k].as_i64().unwrap_or(0) as i32;
        let (x, y, width, height) = (n("x"), n("y"), n("w"), n("h"));
        // Only if its title bar would still be on a display.
        let seen = crate::monitors::all().iter().any(|m| x + width > m.x + 80 && x < m.x + m.w - 80 && y >= m.y - 8 && y < m.y + m.h - 60);
        if seen && width > 200 && height > 200 {
            let _ = w.set_size(PhysicalSize::new(width as u32, height as u32));
            let _ = w.set_position(PhysicalPosition::new(x, y));
        }
        if s["max"] == true {
            let _ = w.maximize();
        }
    }
    let (w2, app) = (w.clone(), app.clone());
    w.on_window_event(move |e| {
        if let WindowEvent::CloseRequested { .. } = e {
            let max = w2.is_maximized().unwrap_or(false);
            if let (Ok(p), Ok(s), Ok(false)) = (w2.outer_position(), w2.inner_size(), w2.is_minimized()) {
                let mut at = json!({ "x": p.x, "y": p.y, "w": s.width, "h": s.height, "max": max });
                let store = app.state::<Store>();
                if max {
                    // Remember the size to go back to, not the maximised one.
                    if let Some(old) = store.records("window").ok().and_then(|r| r.into_iter().find(|r| r["id"] == key.as_str())) {
                        at = old;
                        at["max"] = json!(true);
                    }
                }
                let _ = store.put_record("window", &key, &at);
            }
        }
    });
    Ok(())
}

/// Opens from a key press. Pressing it again in the same window closes it.
fn toggle(app: &AppHandle, id: &str) -> Res<()> {
    if let Some(w) = app.get_webview_window(&format!("app-{id}")) {
        if w.is_focused().unwrap_or(false) {
            return w.close().map_err(err);
        }
    }
    open(app, id, None)
}

#[tauri::command(async)]
pub fn tool_open(app: AppHandle, id: String, arg: Option<Value>) -> Res<()> {
    open(&app, &id, arg)
}

// Keys ------------------------------------------------------------------------------------------------------

/// "Win+Alt+S" as Windows wants it. At least one modifier besides Shift is needed, or typing would trigger it.
fn parse(s: &str) -> Option<(HOT_KEY_MODIFIERS, u32)> {
    let (mut mods, mut key) = (MOD_NOREPEAT, None);
    for p in s.split('+') {
        match p.trim().to_ascii_lowercase().as_str() {
            "win" => mods |= MOD_WIN,
            "ctrl" => mods |= MOD_CONTROL,
            "alt" => mods |= MOD_ALT,
            "shift" => mods |= MOD_SHIFT,
            "space" => key = Some(0x20),
            k if k.len() == 1 && k.as_bytes()[0].is_ascii_alphanumeric() => key = Some(k.to_ascii_uppercase().as_bytes()[0] as u32),
            k => key = Some(k.strip_prefix('f').and_then(|n| n.parse::<u32>().ok()).filter(|n| (1..=24).contains(n))? + 0x6f),
        }
    }
    ((mods & (MOD_WIN | MOD_CONTROL | MOD_ALT)).0 != 0).then_some((mods, key?))
}

/// Keys another program already has.
static TAKEN: Mutex<Vec<&'static str>> = Mutex::new(vec![]);

/// Must run on the thread that owns `hwnd`. Over a fullscreen app the keys are given back, so games get them all.
pub fn register(app: &AppHandle, hwnd: HWND, fullscreen: bool) {
    let store = app.state::<Store>();
    let mut taken = vec![];
    for (i, t) in TOOLS.iter().enumerate() {
        unsafe {
            let _ = UnregisterHotKey(Some(hwnd), i as i32 + 1);
            let key = store.get(&format!("/hotkeys/{}", t.id));
            let Some((mods, vk)) = key.as_str().and_then(parse).filter(|_| !fullscreen) else { continue };
            if RegisterHotKey(Some(hwnd), i as i32 + 1, mods, vk).is_err() {
                taken.push(t.id);
            }
        }
    }
    if !fullscreen {
        let mut cur = TAKEN.lock();
        if *cur != taken {
            *cur = taken.clone();
            let _ = app.emit("hotkeys:taken", taken);
        }
    }
}

pub fn pressed(app: &AppHandle, id: usize) {
    let Some(t) = TOOLS.get(id.wrapping_sub(1)) else { return };
    let app = app.clone();
    std::thread::spawn(move || {
        if let Err(e) = toggle(&app, t.id) {
            eprintln!("[tools] {e}");
        }
    });
}

#[tauri::command]
pub fn hotkeys_taken() -> Vec<&'static str> {
    TAKEN.lock().clone()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn keys_are_understood() {
        assert_eq!(parse("Win+Alt+S"), Some((MOD_NOREPEAT | MOD_WIN | MOD_ALT, 0x53)));
        assert_eq!(parse("Ctrl+Shift+F12"), Some((MOD_NOREPEAT | MOD_CONTROL | MOD_SHIFT, 0x7b)));
        assert_eq!(parse("ctrl + space").map(|k| k.1), Some(0x20));
        for bad in ["", "S", "Shift+S", "Ctrl+", "Ctrl+F99", "Ctrl+nonsense"] {
            assert_eq!(parse(bad), None, "{bad}");
        }
    }
}
