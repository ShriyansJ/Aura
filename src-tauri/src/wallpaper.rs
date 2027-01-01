//! Wallpaper library, composition and application.
//!
//! The chosen image is composed at each monitor's exact pixel size and set as the real Windows wallpaper.
//! Surfaces draw the same file behind their glass, so the two always line up.

use crate::monitors::{self, hash, wide, Monitor};
use crate::store::{err, Res, Store};
use image::{imageops, DynamicImage, GenericImageView, RgbImage};
use parking_lot::Mutex;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::{AppHandle, Emitter, Manager, State};
use windows::core::PCWSTR;
use windows::Win32::System::Com::*;
use windows::Win32::UI::Shell::{DesktopWallpaper, IDesktopWallpaper, DESKTOP_WALLPAPER_POSITION, DWPOS_FILL};

const LIBRARY: &str = include_str!("../../shared/wallpapers.json");
const THEMES: &str = include_str!("../../shared/themes.json");

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Applied {
    pub id: String,
    pub file: String,
}

#[derive(Default)]
pub struct Wallpapers {
    applied: Mutex<HashMap<String, Applied>>,
    lock: Mutex<()>,
    generation: AtomicU64,
}

#[derive(Serialize)]
pub struct Entry {
    id: String,
    title: String,
    tags: Vec<String>,
    favourite: bool,
    imported: bool,
}

/// Initialises COM on this thread for the lifetime of the guard.
pub struct Com(bool);
impl Com {
    pub fn new() -> Self {
        Com(unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE).is_ok() })
    }
}
impl Drop for Com {
    fn drop(&mut self) {
        if self.0 {
            unsafe { CoUninitialize() }
        }
    }
}

fn data_dir(app: &AppHandle, sub: &str) -> Res<PathBuf> {
    let d = app.path().app_local_data_dir().map_err(err)?.join(sub);
    std::fs::create_dir_all(&d).map_err(err)?;
    Ok(d)
}

fn library() -> Vec<Value> {
    serde_json::from_str(LIBRARY).unwrap_or_default()
}

fn theme_wallpaper(theme: &str) -> Option<String> {
    let t: Vec<Value> = serde_json::from_str(THEMES).ok()?;
    t.iter().find(|t| t["id"] == theme)?["wallpaper"].as_str().map(String::from)
}

fn source(app: &AppHandle, id: &str) -> Res<PathBuf> {
    if library().iter().any(|w| w["id"] == id) {
        return Ok(app.path().resource_dir().map_err(err)?.join("wallpapers").join(format!("{id}.jpg")));
    }
    app.state::<Store>()
        .wallpaper_rows()?
        .into_iter()
        .find(|r| r.0 == id)
        .and_then(|r| r.1)
        .map(PathBuf::from)
        .ok_or_else(|| format!("unknown wallpaper {id}"))
}

/// Scales `img` to exactly `w` by `h`.
/// `fill` covers from the centre, `crop` covers with a chosen focus point and zoom, `fit` shows the whole
/// image over a blurred copy of itself instead of black bars.
pub fn compose(img: &DynamicImage, w: u32, h: u32, fit: &str, focus: (f64, f64), zoom: f64) -> RgbImage {
    let (iw, ih) = (img.width() as f64, img.height() as f64);
    let (tw, th) = (w as f64, h as f64);
    let cover = |fx: f64, fy: f64, zoom: f64| {
        let k = (tw / iw).max(th / ih) * zoom.clamp(1.0, 4.0);
        let (cw, ch) = ((tw / k).min(iw).max(1.0), (th / k).min(ih).max(1.0));
        let x = ((iw - cw) * fx.clamp(0.0, 1.0)) as u32;
        let y = ((ih - ch) * fy.clamp(0.0, 1.0)) as u32;
        (x, y, cw as u32, ch as u32)
    };
    let cut = |(x, y, cw, ch): (u32, u32, u32, u32), f| img.crop_imm(x, y, cw, ch).resize_exact(w, h, f).to_rgb8();
    match fit {
        "fit" => {
            let (x, y, cw, ch) = cover(0.5, 0.5, 1.0);
            let small = img.crop_imm(x, y, cw, ch).resize_exact(64.max(w / 24), 36.max(h / 24), imageops::Triangle);
            let mut back =
                DynamicImage::ImageRgb8(imageops::blur(&small.to_rgb8(), 3.0)).resize_exact(w, h, imageops::CatmullRom).to_rgb8();
            back.pixels_mut().for_each(|p| p.0 = p.0.map(|c| (c as u16 * 7 / 10) as u8));
            let front = img.resize(w, h, imageops::Lanczos3).to_rgb8();
            let (ox, oy) = ((w - front.width()) / 2, (h - front.height()) / 2);
            imageops::replace(&mut back, &front, ox as i64, oy as i64);
            back
        }
        "crop" => cut(cover(focus.0, focus.1, zoom), imageops::Lanczos3),
        _ => cut(cover(0.5, 0.5, 1.0), imageops::Lanczos3),
    }
}

fn save_jpeg(img: &RgbImage, path: &Path, quality: u8) -> Res<()> {
    // Write then rename, so a crash never leaves a half-written wallpaper behind.
    let tmp = path.with_extension("tmp");
    let f = std::io::BufWriter::new(std::fs::File::create(&tmp).map_err(err)?);
    image::codecs::jpeg::JpegEncoder::new_with_quality(f, quality).encode_image(img).map_err(err)?;
    std::fs::rename(&tmp, path).map_err(err)
}

fn open_image(path: &Path) -> Res<DynamicImage> {
    image::ImageReader::open(path)
        .and_then(|r| r.with_guessed_format())
        .map_err(|e| format!("Could not open {}: {e}", path.display()))?
        .decode()
        .map_err(|e| format!("Could not read {}: {e}", path.display()))
}

fn composed(app: &AppHandle, m: &Monitor, id: &str, path: &Path, cfg: &Value) -> Res<PathBuf> {
    let stamp = std::fs::metadata(path).and_then(|m| m.modified()).map_err(|e| format!("{}: {e}", path.display()))?;
    let fit = cfg["fit"].as_str().unwrap_or("fill");
    let n = |k: &str, d: f64| cfg[k].as_f64().unwrap_or(d);
    let (fx, fy, zoom) = (n("focusX", 0.5), n("focusY", 0.5), n("zoom", 1.0));
    let params = if fit == "crop" { format!("{fx:.3},{fy:.3},{zoom:.3}") } else { String::new() };
    let key = hash(&format!("{id}|{stamp:?}|{}x{}|{fit}|{params}", m.w, m.h));
    let out = data_dir(app, "composed")?.join(format!("{key}.jpg"));
    if !out.exists() {
        let img = compose(&open_image(path)?, m.w as u32, m.h as u32, fit, (fx, fy), zoom);
        save_jpeg(&img, &out, 93)?;
    }
    Ok(out)
}

/// Finds the name `IDesktopWallpaper` itself uses for a monitor. Virtual and some remote displays have an
/// empty path there, in which case only the whole-desktop form (a null name) works.
unsafe fn target(dw: &IDesktopWallpaper, m: &Monitor, count: usize) -> Option<Vec<u16>> {
    for i in 0..dw.GetMonitorDevicePathCount().unwrap_or(0) {
        let Ok(p) = dw.GetMonitorDevicePathAt(i) else { continue };
        let path = p.to_string().unwrap_or_default();
        CoTaskMemFree(Some(p.0 as *const _));
        if path.is_empty() {
            continue;
        }
        let k = wide(&path);
        let here = dw.GetMonitorRECT(PCWSTR(k.as_ptr())).is_ok_and(|r| (r.left, r.top) == (m.x, m.y));
        if path.eq_ignore_ascii_case(&m.key) || (here && count > 1) {
            return Some(k);
        }
    }
    None
}

unsafe fn current(dw: &IDesktopWallpaper, name: PCWSTR) -> String {
    let Ok(p) = dw.GetWallpaper(name) else { return String::new() };
    let s = p.to_string().unwrap_or_default();
    CoTaskMemFree(Some(p.0 as *const _));
    s
}

/// Unseen tests compose wallpapers for the glass but must never change the one on the screen.
fn hands_off() -> bool {
    crate::system::testing()
}

/// Sets one monitor's wallpaper and reads it back, because the call can report success without doing anything.
unsafe fn show(dw: &IDesktopWallpaper, m: &Monitor, count: usize, file: &str) -> Res<()> {
    let (t, p) = (target(dw, m, count), wide(file));
    let name = t.as_ref().map_or(PCWSTR::null(), |k| PCWSTR(k.as_ptr()));
    if t.is_none() && count > 1 {
        return Err(format!("Windows does not offer {} its own wallpaper.", m.name));
    }
    dw.SetWallpaper(name, PCWSTR(p.as_ptr())).map_err(err)?;
    if !file.is_empty() && !current(dw, name).eq_ignore_ascii_case(file) {
        return Err(format!("Windows did not accept the wallpaper for {}.", m.name));
    }
    Ok(())
}

fn backup(app: &AppHandle, dw: &IDesktopWallpaper, key: &str) -> Res<()> {
    let store = app.state::<Store>();
    let slot = format!("wallpaper:{key}");
    if store.backup(&slot).is_some() {
        return Ok(());
    }
    unsafe {
        let k = wide(key);
        let path = dw
            .GetWallpaper(PCWSTR(k.as_ptr()))
            .ok()
            .and_then(|p| {
                let s = p.to_string().ok();
                CoTaskMemFree(Some(p.0 as *const _));
                s
            })
            .unwrap_or_default();
        let ours = data_dir(app, "composed")?;
        if Path::new(&path).starts_with(&ours) {
            return Ok(()); // Already ours, for example after the database was deleted.
        }
        // Keep a copy in case the original is moved or deleted before the user uninstalls.
        let mut copy = String::new();
        if Path::new(&path).is_file() {
            let to = data_dir(app, "backup")?.join(format!("{}.img", hash(key)));
            if std::fs::copy(&path, &to).is_ok() {
                copy = to.to_string_lossy().into();
            }
        }
        store.backup_once(&slot, &json!({"path": path, "copy": copy}).to_string())?;
        if let Ok(p) = dw.GetPosition() {
            store.backup_once("wallpaper-position", &p.0.to_string())?;
        }
    }
    Ok(())
}

/// Puts back the wallpaper Windows had before AURA first changed it.
pub fn restore(app: &AppHandle) -> Res<()> {
    if hands_off() {
        return Ok(());
    }
    let _com = Com::new();
    let store = app.state::<Store>();
    unsafe {
        let dw: IDesktopWallpaper = CoCreateInstance(&DesktopWallpaper, None, CLSCTX_ALL).map_err(err)?;
        let mons = monitors::all();
        for m in &mons {
            let slot = format!("wallpaper:{}", m.key);
            let Some(v) = store.backup(&slot).and_then(|s| serde_json::from_str::<Value>(&s).ok()) else { continue };
            let pick = ["path", "copy"].into_iter().filter_map(|k| v[k].as_str()).find(|p| Path::new(p).is_file());
            show(&dw, m, mons.len(), pick.unwrap_or(""))?;
            store.backup_clear(&slot);
        }
        if let Some(p) = store.backup("wallpaper-position").and_then(|s| s.parse().ok()) {
            let _ = dw.SetPosition(DESKTOP_WALLPAPER_POSITION(p));
            store.backup_clear("wallpaper-position");
        }
    }
    Ok(())
}

/// What Windows currently shows, for engines where AURA does not own the wallpaper.
fn windows_current(key: &str) -> Option<String> {
    unsafe {
        let dw: IDesktopWallpaper = CoCreateInstance(&DesktopWallpaper, None, CLSCTX_ALL).ok()?;
        let k = wide(key);
        let p = dw.GetWallpaper(PCWSTR(k.as_ptr())).ok()?;
        let s = p.to_string().ok();
        CoTaskMemFree(Some(p.0 as *const _));
        s.filter(|s| Path::new(s).is_file())
    }
}

fn apply(app: &AppHandle) -> Res<()> {
    let state = app.state::<Wallpapers>();
    let ticket = state.generation.fetch_add(1, Ordering::SeqCst) + 1;
    let _one = state.lock.lock();
    if state.generation.load(Ordering::SeqCst) != ticket {
        return Ok(()); // A newer request is waiting, so skip straight to it.
    }
    let _com = Com::new();
    let store = app.state::<Store>();
    let engine = store.get("/wallpaper/engine").as_str().unwrap_or("aura").to_string();
    let mut problem = None;
    let mons = monitors::all();
    let count = mons.len();
    for m in mons {
        let cfg = store.module_for("wallpaper", &m.key);
        let result = (|| -> Res<Applied> {
            if engine == "aura" {
                let id = cfg["id"]
                    .as_str()
                    .map(String::from)
                    .or_else(|| theme_wallpaper(store.get("/theme").as_str().unwrap_or("")))
                    .ok_or("This theme has no wallpaper.")?;
                let file = composed(app, &m, &id, &source(app, &id)?, &cfg)?;
                let next = Applied { id, file: file.to_string_lossy().into() };
                if !hands_off() && state.applied.lock().get(&m.id) != Some(&next) {
                    unsafe {
                        let dw: IDesktopWallpaper =
                            CoCreateInstance(&DesktopWallpaper, None, CLSCTX_ALL).map_err(err)?;
                        backup(app, &dw, &m.key)?;
                        dw.SetPosition(DWPOS_FILL).map_err(err)?;
                        show(&dw, &m, count, &next.file)?;
                    }
                }
                return Ok(next);
            }
            // Another program draws the desktop. Sample its preview, or the static wallpaper, for the glass.
            let path = cfg["external"]["preview"]
                .as_str()
                .filter(|p| engine != "windows" && Path::new(p).is_file())
                .map(String::from)
                .or_else(|| windows_current(&m.key))
                .ok_or("There is no wallpaper to sample.")?;
            let file = composed(app, &m, &path, Path::new(&path), &json!({"fit": "fill"}))?;
            Ok(Applied { id: format!("external:{engine}"), file: file.to_string_lossy().into() })
        })();
        match result {
            Ok(a) => {
                state.applied.lock().insert(m.id.clone(), a);
            }
            Err(e) => problem = Some(e),
        }
    }
    prune(app, &state)?;
    app.emit("wallpaper:changed", &*state.applied.lock()).map_err(err)?;
    problem.map_or(Ok(()), Err)
}

/// Composed images are a cache. Keep the recent ones so switching back is instant.
fn prune(app: &AppHandle, state: &Wallpapers) -> Res<()> {
    let used: Vec<String> = state.applied.lock().values().map(|a| a.file.clone()).collect();
    let mut files: Vec<_> = std::fs::read_dir(data_dir(app, "composed")?)
        .map_err(err)?
        .flatten()
        .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path())))
        .collect();
    files.sort_by(|a, b| b.0.cmp(&a.0));
    for (_, p) in files.into_iter().skip(24) {
        if !used.iter().any(|u| Path::new(u) == p) {
            let _ = std::fs::remove_file(p);
        }
    }
    Ok(())
}

pub fn apply_async(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        if let Err(e) = apply(&app) {
            eprintln!("[wallpaper] {e}");
            let _ = app.emit("problem", e);
        }
    });
}

/// Forgets what was applied, so the next pass sets the Windows wallpaper again.
pub fn forget(app: &AppHandle) {
    app.state::<Wallpapers>().applied.lock().clear();
}

#[tauri::command]
pub fn wallpaper_current(state: State<Wallpapers>) -> HashMap<String, Applied> {
    state.applied.lock().clone()
}

#[tauri::command(async)]
pub fn wallpaper_library(store: State<Store>) -> Res<Vec<Entry>> {
    let rows = store.wallpaper_rows()?;
    let fav = |id: &str| rows.iter().any(|r| r.0 == id && r.3);
    let bundled = library();
    let mut out: Vec<Entry> = rows
        .iter()
        .filter(|r| r.1.is_some())
        .map(|r| Entry {
            id: r.0.clone(),
            title: r.2.clone().unwrap_or_else(|| "Imported".into()),
            tags: vec!["imported".into()],
            favourite: r.3,
            imported: true,
        })
        .collect();
    out.extend(bundled.iter().filter_map(|w| {
        let id = w["id"].as_str()?.to_string();
        Some(Entry {
            favourite: fav(&id),
            title: w["title"].as_str()?.into(),
            tags: w["tags"].as_array()?.iter().filter_map(|t| t.as_str().map(String::from)).collect(),
            id,
            imported: false,
        })
    }));
    Ok(out)
}

/// Path of a small preview, created on first use.
#[tauri::command(async)]
pub fn wallpaper_thumb(app: AppHandle, id: String) -> Res<String> {
    let src = source(&app, &id)?;
    let stamp = std::fs::metadata(&src).and_then(|m| m.modified()).map_err(|e| format!("{}: {e}", src.display()))?;
    let out = data_dir(&app, "thumbs")?.join(format!("{}.jpg", hash(&format!("{id}{stamp:?}"))));
    if !out.exists() {
        save_jpeg(&compose(&open_image(&src)?, 640, 360, "fill", (0.5, 0.5), 1.0), &out, 85)?;
    }
    Ok(out.to_string_lossy().into())
}

#[tauri::command(async)]
pub fn wallpaper_import(app: AppHandle, store: State<Store>, paths: Vec<String>) -> Res<Vec<String>> {
    let dir = data_dir(&app, "wallpapers")?;
    let mut ids = vec![];
    for p in paths {
        let src = Path::new(&p);
        let img = open_image(src)?;
        let (w, h) = img.dimensions();
        if w < 320 || h < 180 {
            return Err(format!("{} is too small for a wallpaper ({w} by {h}).", src.display()));
        }
        let id = format!("user-{}", hash(&format!("{p}{w}{h}{:?}", std::fs::metadata(src).and_then(|m| m.modified()).ok())));
        let ext = src.extension().and_then(|e| e.to_str()).unwrap_or("jpg").to_lowercase();
        let to = dir.join(format!("{id}.{ext}"));
        std::fs::copy(src, &to).map_err(err)?;
        let title = src.file_stem().and_then(|s| s.to_str()).unwrap_or("Imported");
        store.wallpaper_import(&id, &to.to_string_lossy(), title)?;
        ids.push(id);
    }
    Ok(ids)
}

/// Removes an imported wallpaper. Only ever deletes AURA's own copy, never the file it came from.
#[tauri::command(async)]
pub fn wallpaper_remove(app: AppHandle, store: State<Store>, id: String) -> Res<()> {
    let path = source(&app, &id)?;
    if path.starts_with(data_dir(&app, "wallpapers")?) {
        let _ = std::fs::remove_file(&path);
        store.wallpaper_remove(&id)?;
    }
    Ok(())
}

#[tauri::command(async)]
pub fn wallpaper_favourite(store: State<Store>, id: String, on: bool) -> Res<()> {
    store.wallpaper_favourite(&id, on)
}

/// Copies an image into AURA's own storage for the photos widget.
#[tauri::command(async)]
pub fn photos_import(app: AppHandle, paths: Vec<String>) -> Res<Vec<String>> {
    let dir = data_dir(&app, "photos")?;
    paths
        .iter()
        .map(|p| {
            let img = open_image(Path::new(p))?;
            let out = dir.join(format!("{}.jpg", hash(p)));
            save_jpeg(&img.thumbnail(1000, 1000).to_rgb8(), &out, 88)?;
            Ok(out.to_string_lossy().into())
        })
        .collect()
}

// Wallpaper Engine and Lively -------------------------------------------------------------------------------

#[derive(Serialize)]
pub struct External {
    engine: &'static str,
    title: String,
    file: String,
    preview: Option<String>,
    kind: String,
}

fn steam_libraries() -> Vec<PathBuf> {
    let Some(steam) = crate::system::reg_read(r"Software\Valve\Steam", "SteamPath") else { return vec![] };
    let root = PathBuf::from(steam);
    let mut v = vec![root.clone()];
    if let Ok(t) = std::fs::read_to_string(root.join("steamapps/libraryfolders.vdf")) {
        v.extend(
            t.lines()
                .filter_map(|l| l.trim().strip_prefix("\"path\""))
                .map(|p| PathBuf::from(p.trim().trim_matches('"').replace("\\\\", "\\"))),
        );
    }
    v.dedup();
    v
}

fn engine_exe() -> Option<PathBuf> {
    steam_libraries().into_iter().map(|l| l.join("steamapps/common/wallpaper_engine/wallpaper64.exe")).find(|p| p.is_file())
}

fn lively_exe() -> Option<PathBuf> {
    let local = std::env::var("LOCALAPPDATA").ok()?;
    [r"Programs\Lively Wallpaper\Livelycu.exe", r"Programs\Lively Wallpaper\Plugins\Cu\Livelycu.exe"]
        .iter()
        .map(|p| Path::new(&local).join(p))
        .find(|p| p.is_file())
}

#[tauri::command(async)]
pub fn external_engines() -> Value {
    json!({ "wallpaperEngine": engine_exe().is_some(), "lively": lively_exe().is_some() })
}

/// Wallpaper Engine projects and Lively library entries found on this computer.
#[tauri::command(async)]
pub fn external_list() -> Vec<External> {
    let mut dirs: Vec<(&'static str, PathBuf)> = vec![];
    for l in steam_libraries() {
        dirs.push(("wallpaper-engine", l.join("steamapps/workshop/content/431960")));
        for s in ["myprojects", "defaultprojects"] {
            dirs.push(("wallpaper-engine", l.join("steamapps/common/wallpaper_engine/projects").join(s)));
        }
    }
    if let Ok(l) = std::env::var("LOCALAPPDATA") {
        dirs.push(("lively", Path::new(&l).join(r"Lively Wallpaper\Library\wallpapers")));
    }
    let mut out = vec![];
    for (engine, dir) in dirs {
        for d in std::fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.path()) {
            let (info, title, preview) = if engine == "lively" {
                ("LivelyInfo.json", "Title", "Thumbnail")
            } else {
                ("project.json", "title", "preview")
            };
            let Ok(text) = std::fs::read_to_string(d.join(info)) else { continue };
            let Ok(v) = serde_json::from_str::<Value>(text.trim_start_matches('\u{feff}')) else { continue };
            let file = if engine == "lively" { d.clone() } else { d.join(info) };
            out.push(External {
                engine,
                title: v[title].as_str().unwrap_or("Untitled").into(),
                preview: v[preview].as_str().map(|p| d.join(p)).filter(|p| p.is_file()).map(|p| p.to_string_lossy().into()),
                kind: v["type"].as_str().unwrap_or("").to_lowercase(),
                file: file.to_string_lossy().into(),
            });
        }
    }
    out.sort_by(|a, b| a.title.cmp(&b.title));
    out
}

/// A preview the webview may load, since the asset scope only covers AURA's own folders.
#[tauri::command(async)]
pub fn external_thumb(app: AppHandle, file: String) -> Res<String> {
    let e = external_list().into_iter().find(|e| e.file == file).ok_or("not found")?;
    let src = e.preview.ok_or("no preview")?;
    let out = data_dir(&app, "thumbs")?.join(format!("{}.jpg", hash(&src)));
    if !out.exists() {
        save_jpeg(&compose(&open_image(Path::new(&src))?, 640, 360, "fill", (0.5, 0.5), 1.0), &out, 85)?;
    }
    Ok(out.to_string_lossy().into())
}

#[tauri::command(async)]
pub fn external_apply(app: AppHandle, file: String) -> Res<()> {
    let e = external_list().into_iter().find(|e| e.file == file).ok_or("That wallpaper is no longer installed.")?;
    let (exe, args) = match e.engine {
        "lively" => (lively_exe().ok_or("Lively's command line tool was not found.")?, vec!["setwp", "--file", &e.file]),
        _ => (
            engine_exe().ok_or("Wallpaper Engine was not found.")?,
            vec!["-control", "openWallpaper", "-file", &e.file],
        ),
    };
    std::process::Command::new(exe).args(args).spawn().map_err(err)?;
    let store = app.state::<Store>();
    let before = store.settings();
    let after = store.patch(&json!({"wallpaper": {"engine": e.engine, "external": {"file": e.file, "title": e.title, "preview": e.preview}}}))?;
    crate::settings_changed(&app, &before, &after)
}

/// Stops the external engine's wallpaper when the user switches back to AURA's own.
pub fn external_stop(engine: &str) {
    let job = match engine {
        "wallpaper-engine" => engine_exe().map(|e| (e, vec!["-control", "closeWallpaper"])),
        "lively" => lively_exe().map(|e| (e, vec!["closewp", "--monitor", "-1"])),
        _ => None,
    };
    if let Some((exe, args)) = job {
        let _ = std::process::Command::new(exe).args(args).spawn();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Left half red, right half blue.
    fn halves(w: u32, h: u32) -> DynamicImage {
        DynamicImage::ImageRgb8(RgbImage::from_fn(w, h, |x, _| {
            image::Rgb(if x < w / 2 { [255, 0, 0] } else { [0, 0, 255] })
        }))
    }

    #[test]
    fn output_is_always_the_monitor_size() {
        for (w, h) in [(300, 100), (100, 300), (64, 64)] {
            for fit in ["fill", "fit", "crop"] {
                let o = compose(&halves(w, h), 160, 90, fit, (0.5, 0.5), 1.0);
                assert_eq!(o.dimensions(), (160, 90), "{fit} {w}x{h}");
            }
        }
    }

    #[test]
    fn crop_follows_the_focus_point() {
        let img = halves(400, 100);
        let left = compose(&img, 100, 100, "crop", (0.0, 0.5), 1.0);
        let right = compose(&img, 100, 100, "crop", (1.0, 0.5), 1.0);
        assert!(left.get_pixel(50, 50)[0] > 200);
        assert!(right.get_pixel(50, 50)[2] > 200);
    }

    #[test]
    fn every_theme_has_a_wallpaper_in_the_library() {
        let themes: Vec<Value> = serde_json::from_str(THEMES).unwrap();
        let lib = library();
        assert_eq!(themes.len(), 18);
        for t in themes {
            assert!(lib.iter().any(|w| w["id"] == t["wallpaper"]), "{}", t["id"]);
        }
    }
}
