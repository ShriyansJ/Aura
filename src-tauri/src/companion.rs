//! Window movement for the desktop companion. Behaviour and drawing live in the page; this only moves it.

use crate::store::{err, Res};
use crate::surfaces::LAYOUT;
use serde::Serialize;
use std::sync::atomic::Ordering;
use tauri::WebviewWindow;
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
    Ok(Spot { x: r.left, y: r.top, cx: p.x, cy: p.y, layout })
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
