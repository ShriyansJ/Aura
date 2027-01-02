//! Follows Wallpaper Engine: it draws the desktop, and AURA notices which wallpaper it shows.
//!
//! Wallpaper Engine keeps its choice in `config.json` beside its program. Reading that file is cheap and changes
//! nothing. Choosing from AURA goes through its documented `-control` commands.

use crate::store::{err, Res, Store};
use crate::system::hands_off;
use crate::wallpaper::External;
use serde_json::{json, Value};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;
use tauri::{AppHandle, Manager};
use windows::Win32::System::ProcessStatus::EnumProcesses;
use windows::Win32::System::Threading::CREATE_NO_WINDOW;

pub const ENGINE: &str = "wallpaper-engine";
const STORE: &str = "431960";
const NAMES: [&str; 2] = ["wallpaper64.exe", "wallpaper32.exe"];

pub fn steam_libraries() -> Vec<PathBuf> {
    let test = cfg!(debug_assertions).then(|| std::env::var("AURA_STEAM_ROOT").ok()).flatten();
    let Some(steam) = test.or_else(|| crate::system::reg_read(r"Software\Valve\Steam", "SteamPath")) else { return vec![] };
    let root = PathBuf::from(steam);
    let mut v = vec![root.clone()];
    if let Ok(t) = std::fs::read_to_string(root.join("steamapps/libraryfolders.vdf")) {
        for p in t.lines().filter_map(|l| l.trim().strip_prefix("\"path\"")) {
            let p = PathBuf::from(p.trim().trim_matches('"').replace("\\\\", "\\"));
            // The first library is Steam's own folder, often spelled differently.
            if !v.iter().any(|x| plain(x) == plain(&p)) {
                v.push(p);
            }
        }
    }
    v
}

/// The same file can be written with either slash and any capitals.
fn plain(p: &Path) -> String {
    p.to_string_lossy().replace('/', "\\").trim_end_matches('\\').to_lowercase()
}

/// Folders left behind after uninstalling do not count, so this looks for the program itself.
pub fn program() -> Option<PathBuf> {
    steam_libraries().into_iter().flat_map(|l| NAMES.map(|n| l.join("steamapps/common/wallpaper_engine").join(n))).find(|p| p.is_file())
}

fn running() -> Option<PathBuf> {
    let mut ids = vec![0u32; 4096];
    let mut n = 0;
    unsafe {
        EnumProcesses(ids.as_mut_ptr(), (ids.len() * 4) as u32, &mut n).ok()?;
        ids[..n as usize / 4].iter().filter(|p| **p != 0).filter_map(|p| crate::dock::exe_of(*p)).map(PathBuf::from).find(|p| {
            p.file_name().is_some_and(|f| NAMES.iter().any(|n| f.eq_ignore_ascii_case(n)))
        })
    }
}

/// Starts it in the background when it is not running, and waits until it can take commands.
fn wake() -> Res<PathBuf> {
    let exe = program().ok_or("Wallpaper Engine is not installed.")?;
    if hands_off("start wallpaper engine") {
        return Ok(exe);
    }
    if let Some(p) = running() {
        return Ok(p);
    }
    Command::new(&exe).arg("-silent").spawn().map_err(err)?;
    for _ in 0..40 {
        std::thread::sleep(Duration::from_millis(250));
        if let Some(p) = running() {
            std::thread::sleep(Duration::from_secs(2));
            return Ok(p);
        }
    }
    Err("Wallpaper Engine did not start. Open it from Steam and try again.".into())
}

fn control(exe: &Path, args: &[&str]) -> Res<()> {
    if hands_off(&format!("wallpaper engine {}", args[0])) {
        return Ok(());
    }
    Command::new(exe).arg("-control").args(args).creation_flags(CREATE_NO_WINDOW.0).spawn().map(|_| ()).map_err(err)
}

pub fn show(file: &str) -> Res<()> {
    control(&wake()?, &["openWallpaper", "-file", file])
}

/// Only when it is running: closing a wallpaper is no reason to start it.
pub fn close() {
    if let Some(exe) = running().or_else(|| hands_off("look for wallpaper engine").then(PathBuf::new)) {
        let _ = control(&exe, &["closeWallpaper"]);
    }
}

fn config() -> Option<PathBuf> {
    Some(program()?.parent()?.join("config.json"))
}

/// The file on show on the first display, out of Wallpaper Engine's settings. They are kept per Windows user.
fn chosen(config: &str, user: &str) -> Option<String> {
    let v: Value = serde_json::from_str(config.trim_start_matches('\u{feff}')).ok()?;
    let all = v.as_object()?;
    let pick = |c: &Value| {
        let w = c.pointer("/general/wallpaperconfig/selectedwallpapers")?.as_object()?;
        let m = w.get("Monitor0").into_iter().chain(w.values());
        m.filter_map(|m| m["file"].as_str()).find(|f| !f.is_empty()).map(String::from)
    };
    match all.iter().find(|(k, _)| k.eq_ignore_ascii_case(user)) {
        Some((_, mine)) => pick(mine),
        None => all.values().find_map(pick),
    }
}

/// What is known about a chosen file. Loose videos and pictures have no project beside them.
fn describe(file: &str, known: Vec<External>) -> Value {
    let dir = Path::new(file).parent().map(plain);
    match known.into_iter().find(|e| e.engine == ENGINE && Path::new(&e.file).parent().map(plain) == dir) {
        Some(e) => json!({"file": e.file, "title": e.title, "preview": e.preview}),
        None => json!({"file": file, "title": Path::new(file).file_stem().map(|s| s.to_string_lossy()), "preview": null}),
    }
}

fn following(app: &AppHandle) -> bool {
    app.state::<Store>().get("/wallpaper/engine") == ENGINE
}

fn current() -> Option<String> {
    chosen(&std::fs::read_to_string(config()?).ok()?, &std::env::var("USERNAME").unwrap_or_default())
}

/// Takes over what is on show. False when there is nothing yet, as while Steam is still downloading it.
fn note(app: &AppHandle) -> Res<bool> {
    let Some(file) = current().filter(|f| Path::new(f).is_file()) else { return Ok(false) };
    let store = app.state::<Store>();
    let next = describe(&file, crate::wallpaper::external_list());
    let was = store.get("/wallpaper/external");
    if !following(app) || ["file", "title", "preview"].iter().all(|k| was[k] == next[k]) {
        return Ok(true);
    }
    let before = store.settings();
    let after = store.patch(&json!({"wallpaper": {"external": next}}))?;
    crate::settings_changed(app, &before, &after).map(|_| true)
}

/// Runs when it is chosen and when AURA starts. Brings back the wallpaper that closing it took away.
pub fn begin(app: &AppHandle) {
    if !following(app) || program().is_none() {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let last = app.state::<Store>().get("/wallpaper/external/file").as_str().map(String::from);
        let r = match (current(), last) {
            (None, Some(f)) if Path::new(&f).is_file() => show(&f),
            _ => wake().map(|_| ()),
        };
        if let Err(e) = r.and_then(|_| note(&app)) {
            eprintln!("[wallpaper engine] {e}");
        }
    });
}

pub fn start(app: AppHandle) {
    begin(&app);
    std::thread::spawn(move || {
        let mut seen = None;
        let mut watch = crate::backdrop::Watch::default();
        loop {
            std::thread::sleep(Duration::from_secs(2));
            if let Err(e) = watch.tick(&app) {
                eprintln!("[backdrop] {e}");
            }
            if !following(&app) {
                seen = None;
                continue;
            }
            let now = config().and_then(|c| std::fs::metadata(c).ok()?.modified().ok());
            if now.is_some() && now != seen {
                match note(&app) {
                    Ok(true) => seen = now,
                    Ok(false) => {}
                    Err(e) => {
                        seen = now;
                        eprintln!("[wallpaper engine] {e}");
                    }
                }
            }
        }
    });
}

/// Opens Wallpaper Engine's own window, or its page in Steam where it can be installed.
#[tauri::command(async)]
pub fn live_wallpaper_open() -> Res<()> {
    match program() {
        Some(_) if hands_off("open wallpaper engine") => Ok(()),
        Some(p) => Command::new(p).spawn().map(|_| ()).map_err(err),
        None if hands_off("install wallpaper engine") => Ok(()),
        None => crate::dock::open_uri(&format!("steam://install/{STORE}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const CONFIG: &str = r#"{"?installdirectory": "x",
        "other": {"general": {"wallpaperconfig": {"selectedwallpapers": {"Monitor0": {"file": "C:/w/9/scene.pkg"}}}}},
        "Me": {"general": {"wallpaperconfig": {"layout": 0, "selectedwallpapers": {"Monitor1": {"file": "C:/w/2/a.mp4"}, "Monitor0": {"file": "C:/w/1/scene.pkg"}}}}}}"#;

    #[test]
    fn the_first_display_of_this_user_is_followed() {
        assert_eq!(chosen(CONFIG, "me").as_deref(), Some("C:/w/1/scene.pkg"));
        assert_eq!(chosen(r#"{"me": {"general": {"wallpaperconfig": {"selectedwallpapers": {}}}}}"#, "me"), None);
        assert_eq!(chosen("half a fi", "me"), None);
    }

    #[test]
    fn a_file_is_matched_to_its_project_by_folder() {
        let known = || vec![External { engine: ENGINE, title: "Rain".into(), file: r"C:\W\1\project.json".into(), preview: Some("p.jpg".into()), kind: "scene".into() }];
        assert_eq!(describe("C:/w/1/scene.pkg", known())["title"], "Rain");
        assert_eq!(describe("C:/videos/my clip.mp4", known()), json!({"file": "C:/videos/my clip.mp4", "title": "my clip", "preview": null}));
    }
}
