//! Coloured mouse pointers. Windows is only told for this session: the pointers chosen in Windows are never changed,
//! and come back when AURA ends. A second small process sees to that if AURA ends without a word.

use crate::store::{Res, Store};
use crate::system::hands_off;
use parking_lot::Mutex;
use serde::Deserialize;
use std::os::windows::process::CommandExt;
use std::process::{Child, Command};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::LazyLock;
use tauri::{AppHandle, Manager};
use windows::Win32::Graphics::Gdi::{CreateBitmap, DeleteObject};
use windows::Win32::System::Threading::DETACHED_PROCESS;
use windows::Win32::UI::WindowsAndMessaging::*;

pub const ARG: &str = "--cursor-guard";
static ON: AtomicBool = AtomicBool::new(false);
static GUARD: Mutex<Option<Child>> = Mutex::new(None);

#[derive(Deserialize)]
struct Style {
    id: String,
    a: String,
    b: String,
}
#[derive(Deserialize)]
struct Art {
    arrow: Vec<String>,
    hand: Vec<String>,
    styles: Vec<Style>,
}
static ART: LazyLock<Art> = LazyLock::new(|| serde_json::from_str(include_str!("../../shared/cursor.json")).expect("shared/cursor.json is valid"));

fn colour(h: &str) -> Option<[u8; 3]> {
    let n = h.strip_prefix('#').filter(|h| h.len() == 6).and_then(|h| u32::from_str_radix(h, 16).ok())?;
    Some([(n >> 16) as u8, (n >> 8) as u8, n as u8])
}

/// The two colours a choice stands for, top and bottom. None for the pointer Windows already has.
fn colours(cfg: &serde_json::Value) -> Option<[[u8; 3]; 2]> {
    let s = |k: &str| cfg[k].as_str();
    match s("style")? {
        "own" => Some([colour(s("a")?)?, colour(s("b")?)?]),
        id => ART.styles.iter().find(|x| x.id == id).and_then(|x| Some([colour(&x.a)?, colour(&x.b)?])),
    }
}

/// A square picture, blue first as Windows wants it, with a thin dark edge so it shows on any background.
fn draw(art: &[String], [a, b]: [[u8; 3]; 2], k: usize) -> (usize, Vec<u8>) {
    let size = k * 16;
    let at = |x: i32, y: i32| -> u8 {
        if x < 1 || y < 1 {
            return b'.';
        }
        let (x, y) = ((x as usize - 1) / k, (y as usize - 1) / k);
        art.get(y).and_then(|r| r.as_bytes().get(x)).copied().unwrap_or(b'.')
    };
    let mut px = vec![0u8; size * size * 4];
    for y in 0..size as i32 {
        for x in 0..size as i32 {
            let c = match at(x, y) {
                b'#' => {
                    let t = y as f32 / (art.len() * k) as f32;
                    std::array::from_fn(|i| (a[i] as f32 + (b[i] as f32 - a[i] as f32) * t.min(1.0)) as u8)
                }
                b'o' => [0xf7, 0xf4, 0xfb],
                _ if [(1, 0), (-1, 0), (0, 1), (0, -1)].iter().any(|(i, j)| at(x + i, y + j) != b'.') => [0x17, 0x12, 0x1c],
                _ => continue,
            };
            let p = (y as usize * size + x as usize) * 4;
            px[p..p + 4].copy_from_slice(&[c[2], c[1], c[0], 255]);
        }
    }
    (size, px)
}

fn make(art: &[String], c: [[u8; 3]; 2], k: usize, tip: usize) -> Res<HCURSOR> {
    let (n, px) = draw(art, c, k);
    // The mask is all zero: the picture's own transparency decides.
    let mask = vec![0u8; n.div_ceil(16) * 2 * n];
    unsafe {
        let hbm = CreateBitmap(n as i32, n as i32, 1, 32, Some(px.as_ptr() as *const _));
        let hmask = CreateBitmap(n as i32, n as i32, 1, 1, Some(mask.as_ptr() as *const _));
        let info = ICONINFO { fIcon: false.into(), xHotspot: (tip * k + 1) as u32, yHotspot: 1, hbmMask: hmask, hbmColor: hbm };
        let r = CreateIconIndirect(&info);
        let _ = DeleteObject(hbm.into());
        let _ = DeleteObject(hmask.into());
        r.map(|i| HCURSOR(i.0)).map_err(crate::store::err)
    }
}

/// Makes the pointer match the settings.
pub fn sync(app: &AppHandle) -> Res<()> {
    let cfg = app.state::<Store>().get("/cursor");
    let Some(c) = colours(&cfg) else {
        release();
        return Ok(());
    };
    if hands_off(&format!("cursor {}", cfg["style"].as_str().unwrap_or(""))) {
        ON.store(true, Ordering::Relaxed);
        return Ok(());
    }
    // As large as the pointer set in Windows.
    let k = (unsafe { GetSystemMetrics(SM_CXCURSOR) } as usize / 16).clamp(2, 8);
    guard();
    ON.store(true, Ordering::Relaxed);
    for (art, tip, id) in [(&ART.arrow, 0, OCR_NORMAL), (&ART.hand, 3, OCR_HAND)] {
        // Windows takes the cursor over, so it is not freed here.
        unsafe { SetSystemCursor(make(art, c, k, tip)?, id) }.map_err(crate::store::err)?;
    }
    Ok(())
}

/// Has Windows load its own pointers again.
pub fn restore() {
    if !crate::system::testing() {
        let _ = unsafe { SystemParametersInfoW(SPI_SETCURSORS, 0, None, Default::default()) };
    }
}

pub fn release() {
    if !ON.swap(false, Ordering::Relaxed) || hands_off("cursor back") {
        return;
    }
    restore();
    if let Some(mut c) = GUARD.lock().take() {
        let _ = c.kill();
        let _ = c.wait();
    }
}

fn guard() {
    let mut g = GUARD.lock();
    if g.is_some() {
        return;
    }
    let Ok(exe) = std::env::current_exe() else { return };
    match Command::new(exe).args([ARG, &std::process::id().to_string()]).creation_flags(DETACHED_PROCESS.0).spawn() {
        Ok(c) => *g = Some(c),
        Err(e) => eprintln!("[cursor] {e}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_choice_names_its_colours() {
        assert_eq!(colours(&json!({"style": null, "a": "#ffffff", "b": "#000000"})), None);
        assert_eq!(colours(&json!({"style": "own", "a": "#ff0000", "b": "#0000ff"})), Some([[255, 0, 0], [0, 0, 255]]));
        assert_eq!(colours(&json!({"style": "own", "a": "red", "b": "#0000ff"})), None);
        assert_eq!(colours(&json!({"style": "gone"})), None);
        assert!(ART.styles.iter().all(|s| colours(&json!({"style": s.id})).is_some()));
    }

    #[test]
    fn pointers_fit_and_keep_their_tip() {
        for (art, tip) in [(&ART.arrow, 0), (&ART.hand, 3)] {
            assert!(art.len() <= 15 && art.iter().all(|r| r.len() <= 15));
            for k in [2, 3, 4] {
                let (n, px) = draw(art, [[255, 0, 0], [0, 0, 255]], k);
                assert_eq!((n, px.len()), (16 * k, 16 * k * 16 * k * 4));
                // The point that clicks is a drawn one.
                assert_eq!(px[(n + tip * k + 1) * 4 + 3], 255);
                let c = make(art, [[255, 0, 0], [0, 0, 255]], k, tip).unwrap();
                unsafe { DestroyCursor(c).unwrap() };
            }
        }
    }
}
