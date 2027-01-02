//! What is really behind the glass while another program draws the desktop.
//!
//! Wallpaper Engine only comes with small square previews. The layer it draws on can be read back at full size, without
//! icons or windows, so the glass shows what is behind it. The colours of the glass come from the same picture.

use crate::monitors::{self, hash, Monitor};
use crate::store::{Res, Store};
use crate::wallpaper;
use image::{imageops, RgbImage};
use parking_lot::Mutex;
use serde::Serialize;
use std::collections::HashMap;
use std::path::PathBuf;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};
use windows::core::{w, BOOL};
use windows::Win32::Foundation::*;
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::Storage::Xps::{PrintWindow, PRINT_WINDOW_FLAGS};
use windows::Win32::UI::WindowsAndMessaging::*;

// Colours ----------------------------------------------------------------------------------------------------

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Colours {
    pub tint: String,
    pub accent: String,
    pub accent2: String,
}

fn hsl(h: f32, s: f32, l: f32) -> String {
    let a = s * l.min(1.0 - l);
    let c = |n: f32| {
        let k = (n + h / 30.0).rem_euclid(12.0);
        ((l - a * (k - 3.0).min(9.0 - k).clamp(-1.0, 1.0)) * 255.0).round() as u8
    };
    format!("#{:02x}{:02x}{:02x}", c(0.0), c(8.0), c(4.0))
}

/// Hue in degrees, colourfulness and lightness, the last two from 0 to 1.
fn parts(p: [u8; 3]) -> (f32, f32, f32) {
    let [r, g, b] = p.map(|v| v as f32 / 255.0);
    let (max, min) = (r.max(g).max(b), r.min(g).min(b));
    let c = max - min;
    let h = if c == 0.0 {
        0.0
    } else if max == r {
        60.0 * ((g - b) / c).rem_euclid(6.0)
    } else if max == g {
        60.0 * ((b - r) / c + 2.0)
    } else {
        60.0 * ((r - g) / c + 4.0)
    };
    (h, c, (max + min) / 2.0)
}

const BINS: usize = 36;

/// A dark glass in the picture's main colour, and two lighter colours that are really in it.
pub fn colours(img: &RgbImage) -> Colours {
    let small = imageops::resize(img, 96, 54, imageops::Triangle);
    // By how much of the picture has a hue, and by how vivid it is there.
    let (mut area, mut vivid) = ([0f32; BINS], [0f32; BINS]);
    let mut total = 0.0;
    for p in small.pixels() {
        let (h, c, l) = parts(p.0);
        let i = (h / 360.0 * BINS as f32) as usize % BINS;
        area[i] += c;
        vivid[i] += c * c * (1.0 - (l - 0.55).abs());
        total += c;
    }
    let even = |b: &[f32; BINS]| -> [f32; BINS] { std::array::from_fn(|i| b[(i + BINS - 1) % BINS] + b[i] * 2.0 + b[(i + 1) % BINS]) };
    let (area, vivid) = (even(&area), even(&vivid));
    let top = |b: &[f32; BINS], ok: &dyn Fn(usize) -> bool| (0..BINS).filter(|i| ok(*i)).max_by(|x, y| b[*x].total_cmp(&b[*y])).unwrap_or(0);
    let hue = |i: usize| (i as f32 + 0.5) * 360.0 / BINS as f32;
    let main = hue(top(&area, &|_| true));
    let colourful = total / small.pixels().len() as f32;
    if colourful < 0.055 {
        // A picture without colour gets glass without colour.
        let s = (colourful * 1.4).min(0.07);
        return Colours { tint: hsl(main, s, 0.13), accent: hsl(main, s, 0.87), accent2: hsl(main, s, 0.68) };
    }
    let s = (colourful * 2.2).clamp(0.16, 0.55);
    let first = top(&vivid, &|_| true);
    let apart = |i: usize| (i + BINS - first) % BINS;
    let second = top(&vivid, &|i| (4..=BINS - 4).contains(&apart(i)));
    let other = if vivid[second] > vivid[first] * 0.12 { hue(second) } else { hue(first) + 32.0 };
    let pop = (colourful * 3.0).clamp(0.5, 0.92);
    Colours { tint: hsl(main, s, 0.155), accent: hsl(hue(first), pop, 0.74), accent2: hsl(other.rem_euclid(360.0), pop, 0.78) }
}

// The picture ------------------------------------------------------------------------------------------------

/// The window everything behind the icons is drawn in.
unsafe fn layer() -> Option<HWND> {
    let progman = FindWindowW(w!("Progman"), None).ok()?;
    if let Ok(h) = FindWindowExW(Some(progman), None, w!("WorkerW"), None) {
        return Some(h);
    }
    // Older versions of Windows keep it beside the desktop instead of inside it.
    unsafe extern "system" fn each(h: HWND, out: LPARAM) -> BOOL {
        let mut name = [0u16; 16];
        let n = GetClassNameW(h, &mut name) as usize;
        let icons = FindWindowExW(Some(h), None, w!("SHELLDLL_DefView"), None).is_ok();
        if String::from_utf16_lossy(&name[..n]) == "WorkerW" && IsWindowVisible(h).as_bool() && !icons {
            *(out.0 as *mut Option<HWND>) = Some(h);
            return false.into();
        }
        true.into()
    }
    let mut found: Option<HWND> = None;
    let _ = EnumWindows(Some(each), LPARAM(&mut found as *mut _ as isize));
    found
}

fn grab(mons: &[Monitor]) -> Option<Vec<RgbImage>> {
    if cfg!(debug_assertions) {
        if let Ok(p) = std::env::var("AURA_BACKDROP") {
            let img = wallpaper::open_image(&PathBuf::from(p)).ok()?;
            return Some(mons.iter().map(|m| wallpaper::compose(&img, m.w as u32, m.h as u32, "fill", (0.5, 0.5), 1.0)).collect());
        }
    }
    unsafe {
        let hwnd = layer()?;
        let mut r = RECT::default();
        GetWindowRect(hwnd, &mut r).ok()?;
        let (w, h) = (r.right - r.left, r.bottom - r.top);
        if w < 100 || h < 100 {
            return None;
        }
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: w, biHeight: -h, biPlanes: 1, biBitCount: 32, ..Default::default() },
            ..Default::default()
        };
        let dc = CreateCompatibleDC(None);
        let mut bits = std::ptr::null_mut();
        let bmp = CreateDIBSection(Some(dc), &info, DIB_RGB_COLORS, &mut bits, None, 0);
        let out = bmp.as_ref().ok().filter(|_| !bits.is_null()).and_then(|b| {
            let old = SelectObject(dc, (*b).into());
            // 2 asks for what the graphics card drew as well.
            let done = PrintWindow(hwnd, dc, PRINT_WINDOW_FLAGS(2)).as_bool();
            let _ = GdiFlush();
            let px = std::slice::from_raw_parts(bits as *const u8, (w * h * 4) as usize);
            // All black means there was nothing to read.
            let pics = (done && px.chunks_exact(4).step_by(97).any(|c| c[..3].iter().any(|v| *v > 10))).then(|| {
                mons.iter()
                    .map(|m| {
                        RgbImage::from_fn(m.w as u32, m.h as u32, |x, y| {
                            let (x, y) = ((m.x - r.left + x as i32).clamp(0, w - 1), (m.y - r.top + y as i32).clamp(0, h - 1));
                            let i = ((y * w + x) * 4) as usize;
                            image::Rgb([px[i + 2], px[i + 1], px[i]])
                        })
                    })
                    .collect()
            });
            SelectObject(dc, old);
            pics
        });
        if let Ok(b) = bmp {
            let _ = DeleteObject(b.into());
        }
        let _ = DeleteDC(dc);
        out
    }
}

// Keeping up -------------------------------------------------------------------------------------------------

#[derive(Clone)]
struct Shot {
    /// The wallpaper it was taken of.
    of: String,
    file: PathBuf,
    colours: Colours,
}
static SHOTS: Mutex<Option<HashMap<String, Shot>>> = Mutex::new(None);

/// The last picture of this wallpaper on a display, if one was taken.
pub fn shot(monitor: &str, of: &str) -> Option<(PathBuf, Colours)> {
    SHOTS.lock().as_ref()?.get(monitor).filter(|s| s.of == of && s.file.is_file()).map(|s| (s.file.clone(), s.colours.clone()))
}

/// A new wallpaper takes a moment to load, so it is looked at three times, and now and then afterwards since it moves.
const LOOKS: [u64; 3] = [2, 5, 10];
const LATER: Duration = Duration::from_secs(60);

pub struct Watch {
    of: String,
    since: Instant,
    done: usize,
    last: Instant,
    /// The picture as it was, very small.
    seen: HashMap<String, Vec<u8>>,
    /// Whether anything new has been seen since the wallpaper changed.
    fresh: bool,
}
impl Default for Watch {
    fn default() -> Self {
        Self { of: String::new(), since: Instant::now(), done: 0, last: Instant::now(), seen: HashMap::new(), fresh: false }
    }
}

fn change(a: &[u8], b: &[u8]) -> u32 {
    if a.len() != b.len() || a.is_empty() {
        return 255;
    }
    a.iter().zip(b).map(|(x, y)| x.abs_diff(*y) as u32).sum::<u32>() / a.len() as u32
}

impl Watch {
    /// Called every couple of seconds.
    pub fn tick(&mut self, app: &AppHandle) -> Res<()> {
        let store = app.state::<Store>();
        let wall = store.get("/wallpaper");
        let of = match wall["engine"].as_str() {
            Some("wallpaper-engine" | "lively") => wall["external"]["file"].as_str().unwrap_or("").to_string(),
            _ => String::new(),
        };
        if of != self.of {
            (self.of, self.since, self.done, self.fresh) = (of, Instant::now(), 0, self.seen.is_empty());
        }
        let due = LOOKS.get(self.done).map_or_else(|| self.last.elapsed() >= LATER, |s| self.since.elapsed().as_secs() >= *s);
        // A game gets the whole PC, and hides the glass anyway.
        if self.of.is_empty() || !due || crate::shell::shell_state().fullscreen.is_some() {
            return Ok(());
        }
        let settled = self.done >= LOOKS.len();
        self.last = Instant::now();
        self.done += 1;
        let mons = monitors::all();
        let Some(pics) = grab(&mons) else { return Ok(()) };
        let mut news = false;
        for (m, pic) in mons.iter().zip(pics) {
            let tiny = imageops::resize(&pic, 32, 18, imageops::Triangle).into_raw();
            let moved = self.seen.get(&m.id).map_or(255, |was| change(was, &tiny));
            // Most likely still the one from before, which is going away. Or the desktop changed first and was already seen.
            if !self.fresh && moved < 3 && self.done < 2 {
                continue;
            }
            // Until something new was seen the colours may be those of the last wallpaper, so they are not final.
            let sure = self.fresh;
            self.fresh |= moved >= 3;
            let old = SHOTS.lock().as_ref().and_then(|s| s.get(&m.id).cloned()).filter(|s| s.of == self.of && s.file.is_file());
            if old.is_some() && moved < 4 {
                continue;
            }
            let file = wallpaper::data_dir(app, "composed")?.join(format!("live-{}.jpg", hash(&format!("{}{}{:?}", m.id, self.of, std::time::SystemTime::now()))));
            wallpaper::save_jpeg(&pic, &file, 88)?;
            // Clouds drifting by should not keep changing the colours.
            let colours = old.filter(|_| settled && sure).map_or_else(|| colours(&pic), |o| o.colours);
            SHOTS.lock().get_or_insert_default().insert(m.id.clone(), Shot { of: self.of.clone(), file, colours });
            self.seen.insert(m.id.clone(), tiny);
            news = true;
        }
        if news { wallpaper::apply(app) } else { Ok(()) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgb;

    fn rgb(h: &str) -> [u8; 3] {
        [1, 3, 5].map(|i| u8::from_str_radix(&h[i..i + 2], 16).unwrap())
    }
    fn near(h: f32, want: f32) -> bool {
        let d = (h - want).rem_euclid(360.0);
        d.min(360.0 - d) < 16.0
    }

    #[test]
    fn grey_pictures_get_grey_glass() {
        let c = colours(&RgbImage::from_fn(200, 100, |x, _| Rgb([x as u8 + 40; 3])));
        for k in [&c.tint, &c.accent, &c.accent2] {
            assert!(parts(rgb(k)).1 < 0.03, "{c:?}");
        }
    }

    #[test]
    fn the_main_colour_makes_the_glass_and_the_vivid_one_the_accent() {
        // A dull blue night with a small orange lamp.
        let c = colours(&RgbImage::from_fn(200, 100, |x, y| if x < 24 && y < 50 { Rgb([255, 140, 20]) } else { Rgb([30, 50, 110]) }));
        assert!(near(parts(rgb(&c.tint)).0, 225.0), "{c:?}");
        let (a, b) = (parts(rgb(&c.accent)).0, parts(rgb(&c.accent2)).0);
        assert!(near(a, 30.0) && near(b, 225.0) || near(a, 225.0) && near(b, 30.0), "{c:?}");
        assert!(parts(rgb(&c.tint)).2 < 0.2 && parts(rgb(&c.accent)).2 > 0.65, "{c:?}");
    }

    #[test]
    fn one_colour_still_gives_two() {
        let c = colours(&RgbImage::from_pixel(50, 50, Rgb([200, 40, 60])));
        assert_ne!(c.accent, c.accent2);
        assert_eq!(hsl(0.0, 1.0, 0.5), "#ff0000");
        assert_eq!(hsl(240.0, 1.0, 0.5), "#0000ff");
        assert_eq!(hsl(120.0, 0.0, 1.0), "#ffffff");
    }

    /// Reads the layer behind the icons on this PC. Writes one picture to the folder in AURA_OUT.
    #[test]
    #[ignore]
    fn on_this_pc() {
        let t = Instant::now();
        let pics = grab(&monitors::all()).expect("nothing to read");
        println!("{:?} {:?}", t.elapsed(), colours(&pics[0]));
        if let Ok(d) = std::env::var("AURA_OUT") {
            pics[0].save(PathBuf::from(d).join("layer.png")).unwrap();
        }
    }
}
