//! Clipboard history. Off until switched on. Follows the same marks Windows' own history does, so password managers
//! that ask not to be remembered are not. Text is encrypted for this Windows account before it is stored.

use crate::monitors::{hash, unwide, wide};
use crate::pictures;
use crate::store::{err, protect, Res, Store};
use image::{DynamicImage, ImageFormat};
use rusqlite::{params, OptionalExtension};
use serde::Serialize;
use std::path::PathBuf;
use std::sync::mpsc::{channel, Sender};
use std::sync::OnceLock;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};
use windows::core::PCWSTR;
use windows::Win32::Foundation::*;
use windows::Win32::System::DataExchange::*;
use windows::Win32::System::Memory::*;
use windows::Win32::UI::WindowsAndMessaging::GetWindowThreadProcessId;

/// How many unpinned items are kept.
const KEEP: i64 = 24;
const LONGEST: usize = 400_000;
const CF_DIB: u32 = 8;
const CF_UNICODETEXT: u32 = 13;

#[derive(Debug, PartialEq)]
pub enum Content {
    Text(String),
    /// A PNG or BMP file.
    Picture(Vec<u8>),
}

#[derive(Debug)]
pub struct Copied {
    content: Content,
    app: String,
}

static CHANGED: OnceLock<Sender<()>> = OnceLock::new();

pub fn start(app: AppHandle) {
    let (tx, rx) = channel();
    let _ = CHANGED.set(tx);
    let store = app.state::<Store>();
    if !store.flag("/clipboard/keep") {
        let _ = clear(&app, false);
    }
    std::thread::spawn(move || {
        while rx.recv().is_ok() {
            // Programs often write several formats one after another.
            while rx.recv_timeout(Duration::from_millis(60)).is_ok() {}
            let store = app.state::<Store>();
            if !wanted(&store) {
                continue;
            }
            let ignore = store.get("/clipboard/ignore");
            let skip = |name: &str| ignore.as_array().is_some_and(|a| a.iter().any(|i| i.as_str().is_some_and(|i| i.eq_ignore_ascii_case(name))));
            if let Some(c) = read(store.flag("/clipboard/images"), skip) {
                if let Err(e) = accept(&app, c) {
                    eprintln!("[clipboard] {e}");
                }
            }
        }
    });
}

/// Whether Windows should tell us about copies at all.
pub fn wanted(store: &Store) -> bool {
    store.flag("/clipboard/enabled") && !store.flag("/clipboard/paused")
}

pub fn changed() {
    if let Some(tx) = CHANGED.get() {
        let _ = tx.send(());
    }
}

/// Test builds never read or write the real clipboard: it belongs to whoever is using the PC.
fn hands_off() -> bool {
    crate::system::testing()
}

pub fn listen(hwnd: HWND, on: bool) {
    unsafe {
        let _ = RemoveClipboardFormatListener(hwnd);
        if on && !hands_off() {
            let _ = AddClipboardFormatListener(hwnd);
        }
    }
}

// Windows ---------------------------------------------------------------------------------------------------

struct Opened;
impl Opened {
    /// Another program may hold it for a moment.
    fn new() -> Option<Self> {
        for _ in 0..12 {
            if unsafe { OpenClipboard(crate::shell::listener()) }.is_ok() {
                return Some(Opened);
            }
            std::thread::sleep(Duration::from_millis(15));
        }
        None
    }
}
impl Drop for Opened {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseClipboard();
        }
    }
}

fn named(name: &str) -> u32 {
    let n = wide(name);
    unsafe { RegisterClipboardFormatW(PCWSTR(n.as_ptr())) }
}

fn has(format: u32) -> bool {
    unsafe { IsClipboardFormatAvailable(format).is_ok() }
}

unsafe fn bytes(format: u32, limit: usize) -> Option<Vec<u8>> {
    let h = HGLOBAL(GetClipboardData(format).ok()?.0);
    let n = GlobalSize(h);
    if n == 0 || n > limit {
        return None;
    }
    let p = GlobalLock(h);
    if p.is_null() {
        return None;
    }
    let v = std::slice::from_raw_parts(p as *const u8, n).to_vec();
    let _ = GlobalUnlock(h);
    Some(v)
}

fn owner() -> String {
    unsafe {
        let mut pid = 0;
        if let Ok(h) = GetClipboardOwner() {
            GetWindowThreadProcessId(h, Some(&mut pid));
        }
        if pid == std::process::id() {
            return "AURA".into();
        }
        crate::dock::exe_of(pid).map(|p| crate::dock::stem(&p)).unwrap_or_default()
    }
}

fn read(images: bool, skip: impl Fn(&str) -> bool) -> Option<Copied> {
    let app = owner();
    if skip(&app) {
        return None;
    }
    let _open = Opened::new()?;
    unsafe {
        if has(named("ExcludeClipboardContentFromMonitorProcessing")) || has(named("Clipboard Viewer Ignore")) {
            return None;
        }
        let allow = named("CanIncludeInClipboardHistory");
        if has(allow) && bytes(allow, 64).is_some_and(|b| b.iter().take(4).all(|x| *x == 0)) {
            return None;
        }
        // Office programs offer a picture of copied text as well, and the text is what people want.
        if has(CF_UNICODETEXT) {
            let b = bytes(CF_UNICODETEXT, LONGEST * 2)?;
            let w: Vec<u16> = b.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
            let t = unwide(&w);
            return (!t.trim().is_empty()).then_some(Copied { content: Content::Text(t), app });
        }
        if images {
            let png = named("PNG");
            let data = if has(png) { bytes(png, 80 << 20) } else { bytes(CF_DIB, 200 << 20).and_then(bmp) }?;
            return Some(Copied { content: Content::Picture(data), app });
        }
    }
    None
}

/// Adds the file header that a clipboard bitmap lacks.
fn bmp(dib: Vec<u8>) -> Option<Vec<u8>> {
    let u32at = |i: usize| dib.get(i..i + 4).map(|b| u32::from_le_bytes(b.try_into().unwrap()));
    let (head, bits) = (u32at(0)?, u16::from_le_bytes(dib.get(14..16)?.try_into().ok()?));
    let (compression, used) = (u32at(16)?, u32at(32)?);
    let palette = if bits <= 8 { if used == 0 { 1 << bits } else { used } } else { used };
    let masks = if head == 40 && compression == 3 { 12 } else { 0 };
    let offset = 14u32.checked_add(head)?.checked_add(masks)?.checked_add(palette.checked_mul(4)?)?;
    let mut out = b"BM".to_vec();
    out.extend((dib.len() as u32 + 14).to_le_bytes());
    out.extend([0; 4]);
    out.extend(offset.to_le_bytes());
    out.extend(dib);
    Some(out)
}

fn put(items: &[(u32, Vec<u8>)]) -> Res<()> {
    if hands_off() {
        return Ok(());
    }
    let _open = Opened::new().ok_or("Another program is using the clipboard. Try again.")?;
    unsafe {
        EmptyClipboard().map_err(err)?;
        for (format, data) in items {
            let h = GlobalAlloc(GMEM_MOVEABLE, data.len()).map_err(err)?;
            let p = GlobalLock(h) as *mut u8;
            std::ptr::copy_nonoverlapping(data.as_ptr(), p, data.len());
            let _ = GlobalUnlock(h);
            // Windows owns the memory from here on.
            SetClipboardData(*format, Some(HANDLE(h.0))).map_err(err)?;
        }
    }
    Ok(())
}

pub fn set_text(t: &str) -> Res<()> {
    put(&[(CF_UNICODETEXT, wide(t).iter().flat_map(|c| c.to_le_bytes()).collect())])
}

pub fn set_image(img: &DynamicImage) -> Res<()> {
    let png = pictures::encode(img, ImageFormat::Png)?;
    let rgba = img.to_rgba8();
    let (w, h) = rgba.dimensions();
    let mut dib: Vec<u8> = vec![];
    dib.extend(40u32.to_le_bytes());
    dib.extend((w as i32).to_le_bytes());
    dib.extend((h as i32).to_le_bytes());
    dib.extend([1, 0, 32, 0]);
    dib.extend([0; 24]);
    // Programs that only read this format ignore transparency, so show those parts as white.
    for row in rgba.rows().rev() {
        for p in row {
            let [r, g, b, a] = p.0.map(u32::from);
            let on = |c: u32| ((c * a + 255 * (255 - a)) / 255) as u8;
            dib.extend([on(b), on(g), on(r), 255]);
        }
    }
    put(&[(named("PNG"), png), (CF_DIB, dib)])
}

// History ---------------------------------------------------------------------------------------------------

#[derive(Serialize, Debug)]
pub struct Clip {
    id: i64,
    /// `text` or `image`.
    kind: String,
    /// The first part of a text.
    text: String,
    length: usize,
    file: Option<String>,
    w: u32,
    h: u32,
    app: String,
    at: i64,
    pinned: bool,
}

fn folder(app: &AppHandle) -> Res<PathBuf> {
    let d = app.path().app_local_data_dir().map_err(err)?.join("clips");
    std::fs::create_dir_all(&d).map_err(err)?;
    Ok(d)
}

fn accept(app: &AppHandle, c: Copied) -> Res<()> {
    let store = app.state::<Store>();
    match &c.content {
        Content::Text(t) => store.clip_add(&hash(t), "text", Some(&protect(t.as_bytes(), true)?), None, (0, 0), &c.app)?,
        Content::Picture(b) => {
            let (img, _) = pictures::decode(b)?;
            let key = hash(&format!("{:?}{}", img.as_bytes().len(), img.as_bytes().iter().fold(0u64, |h, b| h.wrapping_mul(31).wrapping_add(*b as u64))));
            let file = folder(app)?.join(format!("{key}.png"));
            if !file.exists() {
                std::fs::write(&file, pictures::encode(&img, ImageFormat::Png)?).map_err(err)?;
            }
            store.clip_add(&key, "image", None, Some(&file.to_string_lossy()), (img.width(), img.height()), &c.app)?
        }
    }
    app.emit("clip:changed", ()).map_err(err)
}

impl Store {
    fn clip_add(&self, hash: &str, kind: &str, body: Option<&[u8]>, file: Option<&str>, size: (u32, u32), app: &str) -> Res<()> {
        let db = self.db.lock();
        // Copying something again moves it to the front instead of listing it twice.
        db.execute(
            "INSERT INTO clips(hash,kind,body,file,w,h,app,at) VALUES(?1,?2,?3,?4,?5,?6,?7,unixepoch('subsec')*1000)
             ON CONFLICT(hash) DO UPDATE SET at=excluded.at, app=CASE WHEN excluded.app='AURA' THEN app ELSE excluded.app END",
            params![hash, kind, body, file, size.0, size.1, app],
        )
        .map_err(err)?;
        drop(db);
        self.clip_drop("pinned=0 AND id NOT IN (SELECT id FROM clips WHERE pinned=0 ORDER BY at DESC LIMIT ?1)", KEEP)
    }

    fn clip_drop(&self, which: &str, value: i64) -> Res<()> {
        let db = self.db.lock();
        let mut q = db.prepare(&format!("DELETE FROM clips WHERE {which} RETURNING file")).map_err(err)?;
        let files = q.query_map([value], |r| r.get::<_, Option<String>>(0)).map_err(err)?.flatten().flatten().collect::<Vec<_>>();
        for f in files {
            let _ = std::fs::remove_file(f);
        }
        Ok(())
    }

    fn clips(&self) -> Res<Vec<Clip>> {
        let db = self.db.lock();
        let mut q = db.prepare_cached("SELECT id,kind,body,file,w,h,app,at,pinned FROM clips ORDER BY pinned DESC, at DESC").map_err(err)?;
        let rows = q
            .query_map([], |r| {
                let whole = r.get::<_, Option<Vec<u8>>>(2)?.and_then(|b| protect(&b, false).ok()).map(|b| String::from_utf8_lossy(&b).into_owned()).unwrap_or_default();
                Ok(Clip {
                    id: r.get(0)?,
                    kind: r.get(1)?,
                    length: whole.chars().count(),
                    text: whole.chars().take(6000).collect(),
                    file: r.get(3)?,
                    w: r.get(4)?,
                    h: r.get(5)?,
                    app: r.get(6)?,
                    at: r.get(7)?,
                    pinned: r.get(8)?,
                })
            })
            .map_err(err)?
            .collect::<Result<_, _>>()
            .map_err(err)?;
        Ok(rows)
    }
}

pub fn clear(app: &AppHandle, pinned_too: bool) -> Res<()> {
    app.state::<Store>().clip_drop("pinned<=?1", pinned_too as i64)?;
    app.emit("clip:changed", ()).map_err(err)
}

#[tauri::command(async)]
pub fn clip_list(store: State<Store>) -> Res<Vec<Clip>> {
    store.clips()
}

#[tauri::command(async)]
pub fn clip_copy(app: AppHandle, store: State<Store>, id: i64) -> Res<()> {
    let row: Option<(Option<Vec<u8>>, Option<String>)> =
        store.db.lock().query_row("SELECT body,file FROM clips WHERE id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?))).optional().map_err(err)?;
    match row.ok_or("That item is no longer in the history.")? {
        (Some(b), _) => set_text(&String::from_utf8_lossy(&protect(&b, false)?))?,
        (_, Some(f)) => set_image(&pictures::decode(&std::fs::read(f).map_err(err)?)?.0)?,
        _ => return Ok(()),
    }
    store.db.lock().execute("UPDATE clips SET at=unixepoch('subsec')*1000 WHERE id=?1", [id]).map_err(err)?;
    app.emit("clip:changed", ()).map_err(err)
}

#[tauri::command(async)]
pub fn clip_pin(app: AppHandle, store: State<Store>, id: i64, on: bool) -> Res<()> {
    store.db.lock().execute("UPDATE clips SET pinned=?2 WHERE id=?1", params![id, on]).map_err(err)?;
    app.emit("clip:changed", ()).map_err(err)
}

#[tauri::command(async)]
pub fn clip_delete(app: AppHandle, store: State<Store>, id: i64) -> Res<()> {
    store.clip_drop("id=?1", id)?;
    app.emit("clip:changed", ()).map_err(err)
}

#[tauri::command(async)]
pub fn clip_clear(app: AppHandle, pinned: bool) -> Res<()> {
    clear(&app, pinned)
}

/// Lets the tests put something in the history without touching the real clipboard. Does nothing in release builds.
#[tauri::command(async)]
pub fn clip_pretend(app: AppHandle, text: String, source: String) -> Res<()> {
    if !hands_off() {
        return Err("only for tests".into());
    }
    let store = app.state::<Store>();
    let skipped = store.get("/clipboard/ignore").as_array().is_some_and(|a| a.iter().any(|i| i.as_str().is_some_and(|i| i.eq_ignore_ascii_case(&source))));
    if !wanted(&store) || skipped {
        return Ok(());
    }
    let content = match text.strip_prefix("file:") {
        Some(f) => Content::Picture(std::fs::read(f).map_err(err)?),
        None => Content::Text(text),
    };
    accept(&app, Copied { content, app: source })
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::core::w;
    use windows::Win32::System::StationsAndDesktops::*;
    use windows::Win32::UI::WindowsAndMessaging::*;

    /// Each window station has a clipboard of its own, so this uses a private one and never touches the user's.
    fn private_clipboard() {
        unsafe {
            let st = CreateWindowStationW(PCWSTR::null(), 0, 0x37f, None).unwrap();
            SetProcessWindowStation(st).unwrap();
            let d = CreateDesktopW(w!("t"), PCWSTR::null(), None, Default::default(), 0x1ff, None).unwrap();
            SetThreadDesktop(d).unwrap();
        }
    }

    #[test]
    fn real_clipboard_round_trips_and_respects_private_marks() {
        private_clipboard();
        let seen = |images| read(images, |_| false).map(|c| c.content);
        // A window told of changes, as the real one is.
        let hwnd = unsafe { CreateWindowExW(Default::default(), w!("Static"), w!(""), WS_POPUP, 0, 0, 0, 0, None, None, None, None).unwrap() };
        listen(hwnd, true);
        set_text("héllo\nworld").unwrap();
        let mut m = MSG::default();
        let told = (0..50).any(|_| {
            std::thread::sleep(Duration::from_millis(5));
            unsafe { PeekMessageW(&mut m, Some(hwnd), 0, 0, PM_REMOVE).as_bool() && m.message == WM_CLIPBOARDUPDATE }
        });
        assert!(told, "the listener was not told");
        assert_eq!(seen(true), Some(Content::Text("héllo\nworld".into())));
        assert!(read(true, |_| true).is_none(), "an ignored app was recorded");

        let img = DynamicImage::ImageRgb8(image::RgbImage::from_fn(5, 3, |x, y| image::Rgb([x as u8 * 50, y as u8 * 80, 7])));
        set_image(&img).unwrap();
        let Some(Content::Picture(b)) = seen(true) else { panic!("no picture") };
        assert_eq!(pictures::decode(&b).unwrap().0.to_rgb8(), img.to_rgb8());
        assert_eq!(seen(false), None);

        // What password managers write beside the password.
        for (mark, value) in [("ExcludeClipboardContentFromMonitorProcessing", vec![1, 0, 0, 0]), ("CanIncludeInClipboardHistory", vec![0; 4]), ("Clipboard Viewer Ignore", vec![1])] {
            put(&[(CF_UNICODETEXT, b"s\0e\0c\0\0\0".to_vec()), (named(mark), value)]).unwrap();
            assert_eq!(seen(true), None, "{mark}");
        }
        put(&[(CF_UNICODETEXT, b"o\0k\0\0\0".to_vec()), (named("CanIncludeInClipboardHistory"), vec![1, 0, 0, 0])]).unwrap();
        assert_eq!(seen(true), Some(Content::Text("ok".into())));
    }

    #[test]
    fn plain_bitmaps_get_a_header() {
        let img = DynamicImage::ImageRgb8(image::RgbImage::from_pixel(3, 2, image::Rgb([9, 8, 7])));
        let file = pictures::encode(&img, ImageFormat::Bmp).unwrap();
        let back = bmp(file[14..].to_vec()).unwrap();
        assert_eq!(pictures::decode(&back).unwrap().0.to_rgb8(), img.to_rgb8());
    }

    #[test]
    fn keeps_twenty_four_and_every_pin() {
        let s = Store::open(std::path::Path::new(":memory:")).unwrap();
        let add = |t: &str| s.clip_add(&hash(t), "text", Some(&protect(t.as_bytes(), true).unwrap()), None, (0, 0), "Notepad").unwrap();
        add("pinned");
        s.db.lock().execute("UPDATE clips SET pinned=1", []).unwrap();
        (0..30).for_each(|i| add(&format!("item {i}")));
        add("item 20");
        let c = s.clips().unwrap();
        assert_eq!(c.len(), 25);
        assert_eq!((c[0].text.as_str(), c[1].text.as_str()), ("pinned", "item 20"));
        // Nothing readable reaches the disk.
        let raw: Vec<u8> = s.db.lock().query_row("SELECT body FROM clips WHERE pinned=1", [], |r| r.get(0)).unwrap();
        assert!(!raw.windows(6).any(|w| w == b"pinned"));
        s.clip_drop("pinned<=?1", 0).unwrap();
        assert_eq!(s.clips().unwrap().len(), 1);
    }
}
