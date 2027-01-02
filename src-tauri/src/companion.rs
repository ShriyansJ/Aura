//! Window movement for the desktop companion. Behaviour and drawing live in the page; this only moves it.

use crate::store::{err, Res};
use crate::surfaces::{Engine, Job, FEEDING, LAYOUT};
use parking_lot::Mutex;
use serde::Serialize;
use std::collections::HashMap;
use std::sync::atomic::Ordering;
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use windows::Win32::Foundation::{POINT, RECT};
use windows::Win32::UI::WindowsAndMessaging::*;

#[derive(Serialize)]
pub struct Spot {
    /// Window origin and cursor, both in physical pixels on the virtual desktop.
    x: i32,
    y: i32,
    cx: i32,
    cy: i32,
    layout: u32,
    dock: Option<[i32; 2]>,
}

/// Left and right end of the dock on each display, as the dock itself reports them. Both are 0 while there is nothing
/// to stand on.
static ENDS: Mutex<Option<HashMap<String, [i32; 2]>>> = Mutex::new(None);

#[tauri::command]
pub fn dock_rest(window: WebviewWindow, ends: [i32; 2]) {
    ENDS.lock().get_or_insert_default().insert(monitor_of(&window).into(), ends);
}

/// Surfaces are named after what they are and the display they are on.
fn monitor_of(window: &WebviewWindow) -> &str {
    window.label().split_once('-').map_or("", |l| l.1)
}

fn dock_ends(id: &str) -> Option<[i32; 2]> {
    ENDS.lock().as_ref()?.get(id).copied()
}

#[tauri::command]
pub fn companion_spot(window: WebviewWindow) -> Res<Spot> {
    let layout = LAYOUT.load(Ordering::SeqCst);
    let (mut r, mut p) = (RECT::default(), POINT::default());
    unsafe {
        GetWindowRect(window.hwnd().map_err(err)?, &mut r).map_err(err)?;
        // Refused while the PC is locked or showing a permission prompt. Act as if the pointer were right here.
        if GetCursorPos(&mut p).is_err() {
            p = POINT { x: (r.left + r.right) / 2, y: r.bottom };
        }
    }
    Ok(Spot { x: r.left, y: r.top, cx: p.x, cy: p.y, layout, dock: dock_ends(monitor_of(&window)) })
}

/// Returns false, without moving, when the engine has placed the companion since `layout` was read.
#[tauri::command]
pub fn companion_move(window: WebviewWindow, x: i32, y: i32, layout: u32) -> Res<bool> {
    if layout != LAYOUT.load(Ordering::SeqCst) {
        return Ok(false);
    }
    unsafe {
        SetWindowPos(
            window.hwnd().map_err(err)?,
            None,
            x,
            y,
            0,
            0,
            SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOREDRAW | SWP_ASYNCWINDOWPOS,
        )
        .map_err(err)?;
    }
    Ok(true)
}

fn feeding(app: &AppHandle, engine: &Engine, on: bool) -> Res<()> {
    FEEDING.store(on, Ordering::SeqCst);
    engine.request(Job::Reconcile);
    app.emit("meal:state", on).map_err(err)
}

/// Brings out the food, or puts it away when it is out already.
#[tauri::command]
pub fn meal_open(app: AppHandle, engine: State<Engine>) -> Res<()> {
    feeding(&app, &engine, !FEEDING.load(Ordering::SeqCst))
}

#[tauri::command]
pub fn meal_close(app: AppHandle, engine: State<Engine>) -> Res<()> {
    feeding(&app, &engine, false)
}

#[derive(Serialize)]
pub struct Scene {
    dock: Option<[i32; 2]>,
    /// The cat's window: x, y, width, height.
    cat: Option<[i32; 4]>,
}

/// What stands on the same display as this window, in physical pixels.
#[tauri::command]
pub fn meal_scene(window: WebviewWindow) -> Scene {
    let id = monitor_of(&window);
    let cat = window.app_handle().get_webview_window(&format!("companion-{id}")).and_then(|w| w.hwnd().ok()).and_then(|h| {
        let mut r = RECT::default();
        unsafe { GetWindowRect(h, &mut r) }.ok()?;
        Some([r.left, r.top, r.right - r.left, r.bottom - r.top])
    });
    Scene { dock: dock_ends(id), cat }
}
