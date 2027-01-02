//! Creates and positions the overlay windows ("surfaces") and decides which pixels accept input.

use crate::monitors::{self, Monitor};
use crate::shell;
use crate::store::{err, Res, Store};
use parking_lot::Mutex;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use windows::core::w;
use windows::Win32::Foundation::*;
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
use windows::Win32::UI::WindowsAndMessaging::*;

/// True while the desktop is being rearranged. Lets the desktop layer leave the bottom of the z-order.
pub static EDITING: AtomicBool = AtomicBool::new(false);
/// True while the user has hidden everything from the tray.
pub static HIDDEN: AtomicBool = AtomicBool::new(false);
/// True while the cat is being fed.
pub static FEEDING: AtomicBool = AtomicBool::new(false);

const PIN_BOTTOM: usize = 1;
const NO_ACTIVATE: usize = 2;

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Kind {
    Fx,
    Desktop,
    Dock,
    Notch,
    Companion,
    /// Food to choose from, and the bowl. Only while the cat is being fed.
    Meal,
    Toasts,
}

impl Kind {
    const ALL: [Kind; 7] = [Kind::Fx, Kind::Desktop, Kind::Dock, Kind::Notch, Kind::Companion, Kind::Meal, Kind::Toasts];
    fn name(self) -> &'static str {
        match self {
            Kind::Fx => "fx",
            Kind::Desktop => "desktop",
            Kind::Dock => "dock",
            Kind::Notch => "notch",
            Kind::Companion => "companion",
            Kind::Meal => "meal",
            Kind::Toasts => "toasts",
        }
    }
    fn of(label: &str) -> Option<Kind> {
        Kind::ALL.into_iter().find(|k| label.split('-').next() == Some(k.name()))
    }
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

/// Counts the times the engine placed the companion. Moves planned against an older layout are ignored.
pub static LAYOUT: AtomicU32 = AtomicU32::new(0);

/// Engine requests, coalesced on a worker so bursts of display or settings events cause one pass.
pub enum Job {
    Reconcile,
    /// Explorer restarted: windows it owned are gone or orphaned.
    Rebuild,
}

pub struct Engine {
    tx: Mutex<Sender<Job>>,
    placed: Mutex<HashMap<String, (Rect, bool)>>,
}

impl Engine {
    pub fn start(app: AppHandle) -> Self {
        let (tx, rx) = channel::<Job>();
        std::thread::spawn(move || {
            while let Ok(job) = rx.recv() {
                let mut rebuild = matches!(job, Job::Rebuild);
                while let Ok(next) = rx.recv_timeout(Duration::from_millis(120)) {
                    rebuild |= matches!(next, Job::Rebuild);
                }
                if let Err(e) = reconcile(&app, rebuild) {
                    eprintln!("[surfaces] {e}");
                }
            }
        });
        Self { tx: Mutex::new(tx), placed: Mutex::new(HashMap::new()) }
    }

    pub fn request(&self, job: Job) {
        let _ = self.tx.lock().send(job);
    }
}

fn px(v: f64, scale: f64) -> i32 {
    (v * scale).round() as i32
}

/// The window rectangle for a surface. Windows are as large as the element can ever get, and the
/// region reported by the page limits what is visible to input, so expanding never resizes a window.
pub fn geometry(kind: Kind, m: &Monitor, cfg: &Value) -> Rect {
    let num = |k: &str, d: f64| cfg[k].as_f64().unwrap_or(d);
    let s = m.scale;
    let [wx, wy, ww, wh] = m.work;
    match kind {
        Kind::Desktop | Kind::Fx => Rect { x: m.x, y: m.y, w: m.w, h: m.h },
        // Where the cat can walk.
        Kind::Meal => Rect { x: wx, y: wy, w: ww, h: wh },
        Kind::Notch => {
            let w = px(960.0, s).min(m.w);
            // As tall as its tallest tab with a line of lyrics, and its shadow.
            let h = px(280.0, s).min(m.h);
            let centre = m.x + (m.w as f64 * num("position", 0.5).clamp(0.0, 1.0)) as i32;
            Rect { x: (centre - w / 2).clamp(m.x, m.x + m.w - w), y: m.y, w, h }
        }
        Kind::Dock => {
            // Room for magnified icons, tooltips, the context menu, and a folder or the notifications.
            let depth = px(num("iconSize", 38.0) * num("magnify", 1.3) + 500.0, s);
            match cfg["edge"].as_str().unwrap_or("bottom") {
                "left" => Rect { x: wx, y: wy, w: depth.min(ww), h: wh },
                "right" => Rect { x: wx + ww - depth.min(ww), y: wy, w: depth.min(ww), h: wh },
                "top" => Rect { x: wx, y: wy, w: ww, h: depth.min(wh) },
                _ => Rect { x: wx, y: wy + wh - depth.min(wh), w: ww, h: depth.min(wh) },
            }
        }
        Kind::Toasts => {
            // Room for a few cards and the distance they slide.
            let (w, h) = (px(400.0, s).min(ww), px(560.0, s).min(wh));
            let corner = cfg["corner"].as_str().unwrap_or("top-right");
            Rect {
                x: if corner.ends_with("left") { wx } else { wx + ww - w },
                y: if corner.starts_with("bottom") { wy + wh - h } else { wy },
                w,
                h,
            }
        }
        Kind::Companion => {
            let (w, h) = (px(260.0, s).min(ww), px(290.0, s).min(wh));
            // Saved as a fraction of the free space, so it holds on any resolution.
            let at = |k: &str, d: f64| cfg["pos"][k].as_f64().unwrap_or(d).clamp(0.0, 1.0);
            Rect {
                x: wx + ((ww - w) as f64 * at("x", 0.6)) as i32,
                // On the dock until it was put down elsewhere, and in the air only without gravity. The page corrects it if the dock has changed.
                y: wy + ((wh - h) as f64 * if cfg["gravity"] == false { at("y", 1.0) } else { 1.0 }).round() as i32 - if cfg["pos"].is_null() || cfg["pos"]["up"] == true { px(num("perch", 0.0), s).min(wh - h) } else { 0 },
                w,
                h,
            }
        }
    }
}

fn wanted(app: &AppHandle, store: &Store, mons: &[Monitor]) -> Vec<(Kind, Monitor, Value)> {
    let mut out = vec![];
    if HIDDEN.load(Ordering::Relaxed) {
        return out;
    }
    for kind in Kind::ALL {
        let module = match kind {
            Kind::Fx | Kind::Desktop => "desktop",
            Kind::Toasts => "notifications",
            Kind::Meal => "companion",
            k => k.name(),
        };
        let targets: Vec<&Monitor> = match kind {
            Kind::Fx | Kind::Desktop => mons.iter().collect(),
            _ => monitors::select(mons, store.get(&format!("/{module}/monitor")).as_str().unwrap_or("primary")),
        };
        for m in targets {
            let mut cfg = store.module_for(module, &m.key);
            if kind == Kind::Companion {
                let d = store.module_for("dock", &m.key);
                if d["enabled"] == true && d["autoHide"] == false && d["edge"] == "bottom" {
                    let v = |k: &str| d[k].as_f64().unwrap_or(0.0);
                    cfg["perch"] = json!(v("iconSize") + v("padding") * 2.0 + v("margin") - 2.0);
                }
            }
            if kind == Kind::Toasts {
                // Only exists while something can appear in it.
                let on = (cfg["enabled"] == true && cfg["place"] != "notch") || store.flag("/music/announce") || app.state::<crate::reminders::Reminders>().any();
                cfg["enabled"] = json!(on);
            }
            let on = cfg["enabled"].as_bool().unwrap_or(true)
                && (kind != Kind::Meal || FEEDING.load(Ordering::SeqCst))
                && (kind != Kind::Fx
                    || (cfg["effects"].as_bool().unwrap_or(false) && !store.flag("/general/reducedMotion")));
            if on {
                out.push((kind, m.clone(), cfg));
            }
        }
    }
    out
}

fn reconcile(app: &AppHandle, rebuild: bool) -> Res<()> {
    let store = app.state::<Store>();
    let engine = app.state::<Engine>();
    let mons = monitors::all();
    if mons.is_empty() {
        return Ok(()); // Every display is asleep or detached. WM_DISPLAYCHANGE follows when one returns.
    }
    store.adopt_monitor(&mons.iter().map(|m| m.key.as_str()).collect::<Vec<_>>())?;
    for m in &mons {
        store.seen_monitor(&m.key, &m.name);
    }
    let wanted = wanted(app, &store, &mons);
    if !wanted.iter().any(|(k, ..)| *k == Kind::Companion) {
        FEEDING.store(false, Ordering::SeqCst); // Nobody to feed, now or when it comes back.
    }
    let labels: HashSet<String> = wanted.iter().map(|(k, m, _)| format!("{}-{}", k.name(), m.id)).collect();

    for (label, win) in app.webview_windows() {
        let Some(kind) = Kind::of(&label) else { continue };
        let pinned = matches!(kind, Kind::Desktop | Kind::Fx);
        if !labels.contains(&label) || (rebuild && pinned) {
            let _ = win.destroy();
            engine.placed.lock().remove(&label);
        }
    }

    for (kind, m, cfg) in wanted {
        let label = format!("{}-{}", kind.name(), m.id);
        let rect = geometry(kind, &m, &cfg);
        let topmost = match kind {
            Kind::Notch | Kind::Toasts | Kind::Meal => true,
            Kind::Dock | Kind::Companion => cfg["layer"].as_str() != Some("desktop"),
            _ => false,
        };
        let win = match live_window(app, &label) {
            Some(w) => w,
            None => {
                // The old window may have died with Explorer, so what is known about it no longer applies.
                engine.placed.lock().remove(&label);
                create(app, kind, &label, &m)?
            }
        };
        let state = (rect, topmost);
        if engine.placed.lock().insert(label.clone(), state) != Some(state) {
            if kind == Kind::Companion {
                LAYOUT.fetch_add(1, Ordering::SeqCst);
            }
            place(&win, rect, topmost)?;
        }
    }
    app.emit("monitors:changed", &mons).map_err(err)
}

/// `destroy` is asynchronous, and Explorer can take our owned windows with it, so check the handle too.
fn live_window(app: &AppHandle, label: &str) -> Option<WebviewWindow> {
    for _ in 0..40 {
        let w = app.get_webview_window(label)?;
        match w.hwnd() {
            Ok(h) if unsafe { IsWindow(Some(h)).as_bool() } => return Some(w),
            _ => std::thread::sleep(Duration::from_millis(25)),
        }
    }
    None
}

/// All webviews must share identical arguments to share one browser process.
pub fn browser_args() -> String {
    let mut a = String::from(
        "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,msEdgeSidebarV2 \
         --process-per-site --autoplay-policy=no-user-gesture-required",
    );
    if cfg!(debug_assertions) {
        if let Ok(p) = std::env::var("AURA_DEBUG_PORT") {
            a += &format!(" --remote-debugging-port={p} --remote-allow-origins=*");
        }
    }
    a
}

fn create(app: &AppHandle, kind: Kind, label: &str, m: &Monitor) -> Res<WebviewWindow> {
    let boot = json!({ "surface": kind.name(), "monitor": m });
    let passive = kind != Kind::Desktop;
    let win = WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into()))
        .title(format!("AURA {}", kind.name()))
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .skip_taskbar(true)
        .resizable(false)
        .focused(false)
        .focusable(!passive)
        .visible(false)
        .additional_browser_args(&browser_args())
        .initialization_script(format!("window.__AURA__ = {boot};"))
        .build()
        .map_err(err)?;
    if kind == Kind::Fx {
        win.set_ignore_cursor_events(true).map_err(err)?;
    }
    let w2 = win.clone();
    win.run_on_main_thread(move || {
        if let Ok(hwnd) = w2.hwnd() {
            unsafe { prepare(hwnd, kind) }
        }
    })
    .map_err(err)?;
    Ok(win)
}

unsafe fn prepare(hwnd: HWND, kind: Kind) {
    let mut ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32 | WS_EX_TOOLWINDOW.0;
    ex &= !WS_EX_APPWINDOW.0;
    let mut flags = 0;
    if kind != Kind::Desktop {
        ex |= WS_EX_NOACTIVATE.0;
        flags |= NO_ACTIVATE;
    }
    if matches!(kind, Kind::Desktop | Kind::Fx) {
        flags |= PIN_BOTTOM;
        // Owned by the desktop, so "Show desktop" does not hide it.
        if let Ok(progman) = FindWindowW(w!("Progman"), None) {
            SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, progman.0 as isize);
        }
    }
    SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex as isize);
    let _ = SetWindowSubclass(hwnd, Some(subclass), 1, flags);
    // Passes through the subclass, which takes the frame off.
    SetWindowLongPtrW(hwnd, GWL_STYLE, GetWindowLongPtrW(hwnd, GWL_STYLE));
    // Nothing accepts input until the page says where its content is.
    if kind != Kind::Fx {
        SetWindowRgn(hwnd, Some(CreateRectRgn(0, 0, 0, 0)), true);
    }
}

fn frameless(style: u32) -> u32 {
    style & !(WS_CAPTION | WS_THICKFRAME | WS_SYSMENU | WS_MINIMIZEBOX | WS_MAXIMIZEBOX).0 | WS_POPUP.0
}

unsafe extern "system" fn subclass(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM, _: usize, flags: usize) -> LRESULT {
    match msg {
        WM_WINDOWPOSCHANGING if flags & PIN_BOTTOM != 0 && !EDITING.load(Ordering::Relaxed) => {
            let p = &mut *(l.0 as *mut WINDOWPOS);
            p.hwndInsertAfter = HWND_BOTTOM;
            p.flags &= !SWP_NOZORDER;
        }
        // The toolkit keeps a frame on borderless windows and only covers it. Once a window has a region Windows paints
        // that frame itself, as an old-style title bar, so there must not be one.
        WM_STYLECHANGING if w.0 as i32 == GWL_STYLE.0 => {
            let s = &mut *(l.0 as *mut STYLESTRUCT);
            s.styleNew = frameless(s.styleNew);
        }
        WM_MOUSEACTIVATE if flags & NO_ACTIVATE != 0 => return LRESULT(MA_NOACTIVATE as isize),
        // The engine owns sizes. Letting the toolkit react to a DPI change would fight it.
        WM_DPICHANGED => return LRESULT(0),
        _ => {}
    }
    DefSubclassProc(hwnd, msg, w, l)
}

fn place(win: &WebviewWindow, r: Rect, topmost: bool) -> Res<()> {
    let hwnd = win.hwnd().map_err(err)?;
    let after = if topmost { HWND_TOPMOST } else { HWND_NOTOPMOST };
    unsafe {
        SetWindowPos(hwnd, Some(after), r.x, r.y, r.w, r.h, SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_FRAMECHANGED)
            .map_err(err)
    }
}

/// Limits a surface's input and painting to rectangles given in CSS pixels. `null` means the whole window.
#[tauri::command]
pub fn surface_region(window: WebviewWindow, rects: Option<Vec<[f64; 4]>>) -> Res<()> {
    let hwnd = window.hwnd().map_err(err)?;
    let s = window.scale_factor().map_err(err)?;
    unsafe {
        let rgn = rects.map(|rects| {
            let all = CreateRectRgn(0, 0, 0, 0);
            for [x, y, w, h] in rects {
                let r = CreateRectRgn(
                    (x * s).floor() as i32,
                    (y * s).floor() as i32,
                    ((x + w) * s).ceil() as i32,
                    ((y + h) * s).ceil() as i32,
                );
                CombineRgn(Some(all), Some(all), Some(r), RGN_OR);
                let _ = DeleteObject(r.into());
            }
            all
        });
        // The system owns the region after this call.
        if SetWindowRgn(hwnd, rgn, true) == 0 {
            return Err("could not set the window region".into());
        }
    }
    Ok(())
}

/// Makes a surface ignore the mouse entirely, for use over games.
#[tauri::command]
pub fn surface_passthrough(window: WebviewWindow, on: bool) -> Res<()> {
    // Not `set_ignore_cursor_events`: the toolkit believes these windows are hidden, because the engine shows
    // them itself, and hides them for real when it rewrites their styles.
    let hwnd = window.hwnd().map_err(err)?;
    unsafe {
        let bits = (WS_EX_TRANSPARENT | WS_EX_LAYERED).0 as isize;
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, if on { ex | bits } else { ex & !bits });
    }
    Ok(())
}

pub fn set_editing(app: &AppHandle, on: bool) -> Res<()> {
    EDITING.store(on, Ordering::Relaxed);
    for (label, win) in app.webview_windows() {
        if Kind::of(&label) != Some(Kind::Desktop) {
            continue;
        }
        let hwnd = win.hwnd().map_err(err)?;
        unsafe {
            let after = if on { HWND_TOP } else { HWND_BOTTOM };
            SetWindowPos(hwnd, Some(after), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE).map_err(err)?;
            if on {
                shell::bring_to_front(hwnd);
            }
        }
    }
    app.emit("edit:changed", on).map_err(err)
}

#[tauri::command(async)]
pub fn desktop_edit(app: AppHandle, on: bool) -> Res<()> {
    set_editing(&app, on)
}

#[tauri::command]
pub fn desktop_editing() -> bool {
    EDITING.load(Ordering::Relaxed)
}

/// Rebuilds the companion and other surfaces at their configured position.
#[tauri::command]
pub fn surfaces_reconcile(engine: State<Engine>) {
    engine.placed.lock().clear();
    engine.request(Job::Reconcile);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mon(scale: f64) -> Monitor {
        Monitor {
            key: "k".into(), id: "i".into(), name: "n".into(),
            x: -2560, y: 100, w: 2560, h: 1440, work: [-2560, 100, 2560, 1392], scale, primary: false,
        }
    }

    fn inside(r: Rect, m: &Monitor) -> bool {
        r.x >= m.x && r.y >= m.y && r.x + r.w <= m.x + m.w && r.y + r.h <= m.y + m.h
    }

    #[test]
    fn every_surface_stays_on_its_monitor() {
        // A display left of the primary has negative coordinates, the usual source of misplacement.
        for scale in [1.0, 1.25, 1.5, 2.0, 3.0] {
            let m = mon(scale);
            for kind in Kind::ALL {
                for edge in ["bottom", "top", "left", "right"] {
                    for p in [0.0, 0.5, 1.0] {
                        let cfg = json!({"edge": edge, "position": p, "iconSize": 72, "magnify": 2.0, "pos": {"x": p, "y": p}});
                        let r = geometry(kind, &m, &cfg);
                        assert!(inside(r, &m), "{kind:?} {edge} {p} at {scale}: {r:?}");
                    }
                }
            }
        }
    }

    #[test]
    fn bottom_dock_sits_on_the_work_area() {
        let r = geometry(Kind::Dock, &mon(1.0), &json!({"edge": "bottom"}));
        assert_eq!(r.y + r.h, 100 + 1392);
    }

    #[test]
    fn the_cat_hangs_in_the_air_only_without_gravity() {
        let y = |gravity: bool, pos: Value| geometry(Kind::Companion, &mon(1.0), &json!({"gravity": gravity, "perch": 50.0, "pos": pos})).y;
        let floor = 100 + 1392 - 290;
        assert_eq!(y(true, json!({"x": 0.5, "y": 0.5})), floor);
        assert_eq!(y(false, json!({"x": 0.5, "y": 0.5})), 100 + (1392 - 290) / 2);
        for gravity in [true, false] {
            assert_eq!(y(gravity, Value::Null), floor - 50);
            assert_eq!(y(gravity, json!({"x": 0.5, "y": 1.0, "up": true})), floor - 50);
        }
    }

    #[test]
    fn labels_map_back_to_kinds() {
        assert_eq!(Kind::of("dock-00ff"), Some(Kind::Dock));
        assert_eq!(Kind::of("settings"), None);
    }
}
