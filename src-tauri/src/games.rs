//! Installed games from Steam, Epic and Riot, and any the user adds.
//!
//! Everything is read from what the launchers already keep on this PC: no sign-in and no network. Games are started
//! the way their own shortcuts do it, so the launcher still checks for updates and logs the time.

use crate::dock::{self, Running};
use crate::homes;
use crate::monitors::hash;
use crate::store::{Res, Store};
use crate::system::hands_off;
use crate::wallpaper;
use parking_lot::Mutex;
use serde::Serialize;
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State};

const KIND: &str = "game";

/// What a launcher says about a game.
#[derive(Clone, Default, Debug)]
struct Found {
    target: String,
    title: String,
    from: &'static str,
    icon: String,
    exe: Option<String>,
    aumid: Option<String>,
    art: Option<PathBuf>,
    last: Option<i64>,
    minutes: Option<i64>,
    /// Steam also sells programs, which are left out until asked for.
    program: bool,
}

#[derive(Serialize, Clone, Debug)]
pub struct Game {
    id: String,
    title: String,
    from: &'static str,
    last: Option<i64>,
    minutes: Option<i64>,
    /// Steam counts for itself. For the rest AURA counts while it runs.
    counted: bool,
    favourite: bool,
    hidden: bool,
    added: bool,
    running: bool,
    #[serde(skip)]
    found: Found,
}

fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs() as i64)
}
fn id_of(target: &str) -> String {
    format!("game-{}", hash(&target.to_lowercase()))
}

// Steam ------------------------------------------------------------------------------------------------------

/// Steam's text files: names and values in quotes, with braces for what belongs together. Names come out in lower case.
fn vdf(text: &str) -> Value {
    let mut stack = vec![(String::new(), Map::new())];
    let mut key: Option<String> = None;
    let mut c = text.chars();
    while let Some(ch) = c.next() {
        match ch {
            '"' => {
                let mut s = String::new();
                while let Some(x) = c.next() {
                    match x {
                        '"' => break,
                        '\\' => s.extend(c.next()),
                        x => s.push(x),
                    }
                }
                match key.take() {
                    None => key = Some(s.to_lowercase()),
                    Some(k) => drop(stack.last_mut().map(|t| t.1.insert(k, json!(s)))),
                }
            }
            '{' => stack.push((key.take().unwrap_or_default(), Map::new())),
            '}' if stack.len() > 1 => {
                let (k, v) = stack.pop().unwrap_or_default();
                if let Some(t) = stack.last_mut() {
                    t.1.insert(k, Value::Object(v));
                }
            }
            _ => {}
        }
    }
    Value::Object(stack.swap_remove(0).1)
}
fn number(v: &Value) -> Option<i64> {
    v.as_str()?.parse().ok().filter(|n| *n > 0)
}

/// The kind of each app ("game", "tool", "application"), out of one of Steam's 256 app files.
/// Layout: a header of eleven numbers, an index with 80 bytes for each app, the names used as keys, then the data.
fn kinds_in(b: &[u8], want: &HashSet<u32>, out: &mut HashMap<u32, String>) -> Option<()> {
    let n = |at: usize| Some(u32::from_le_bytes(b.get(at..at + 4)?.try_into().ok()?) as usize);
    if n(0)? != 0x0756_442a {
        return None;
    }
    let (count, index, names) = (n(16)?, n(20)?, n(28)?);
    let keys: Vec<&[u8]> = b.get(44 + index..44 + index + names)?.split(|c| *c == 0).collect();
    for i in 0..count {
        let e = 44 + i * 80;
        let app = n(e)? as u32;
        if !want.contains(&app) {
            continue;
        }
        // Each app's data begins with a checksum.
        let start = 44 + index + names + n(e + 4)?;
        let (mut p, end) = (start + 20, start + n(e + 8)?);
        let mut path: Vec<&[u8]> = vec![];
        while p < end {
            let what = *b.get(p)?;
            p += 1;
            if what == 8 {
                if path.pop().is_none() {
                    break;
                }
                continue;
            }
            let key = *keys.get(n(p)?)?;
            p += 4;
            match what {
                0 => path.push(key),
                1 => {
                    let len = b.get(p..)?.iter().position(|c| *c == 0)?;
                    if key == b"type" && path.len() == 2 && path[1] == b"common" {
                        out.insert(app, String::from_utf8_lossy(&b[p..p + len]).to_lowercase());
                        break;
                    }
                    p += len + 1;
                }
                2 | 3 | 4 | 6 => p += 4,
                7 | 10 => p += 8,
                _ => break,
            }
        }
    }
    Some(())
}

/// The picture Steam shows in its library, upright if there is one. Your own choice comes first.
fn steam_art(steam: &Path, user: Option<&Path>, app: &str) -> Option<PathBuf> {
    let own = user.and_then(|u| ["png", "jpg"].iter().map(|e| u.join(format!("grid/{app}p.{e}"))).find(|p| p.is_file()));
    own.or_else(|| {
        let dir = steam.join("appcache/librarycache").join(app);
        let mut all = vec![];
        for p in std::fs::read_dir(dir).ok()?.flatten().map(|e| e.path()) {
            // Newer pictures are one folder further down.
            if p.is_dir() { all.extend(std::fs::read_dir(p).into_iter().flatten().flatten().map(|e| e.path())) } else { all.push(p) }
        }
        ["library_600x900.jpg", "library_capsule.jpg", "library_header.jpg", "header.jpg"].iter().find_map(|n| all.iter().find(|p| p.file_name().is_some_and(|f| f.eq_ignore_ascii_case(n))).cloned())
    })
}

fn steam(libraries: &[PathBuf]) -> Vec<Found> {
    let Some(root) = libraries.first() else { return vec![] };
    // Several people can use Steam on one PC. The one who used it last is the one sitting here.
    let user = std::fs::read_dir(root.join("userdata")).ok().and_then(|d| {
        d.flatten().map(|e| e.path().join("config")).filter_map(|p| Some((std::fs::metadata(p.join("localconfig.vdf")).ok()?.modified().ok()?, p))).max_by_key(|x| x.0).map(|x| x.1)
    });
    let played = user.as_ref().and_then(|u| std::fs::read(u.join("localconfig.vdf")).ok()).map(|t| vdf(&String::from_utf8_lossy(&t))).unwrap_or_default();
    let played = played.pointer("/userlocalconfigstore/software/valve/steam/apps").cloned().unwrap_or_default();
    let mut out: Vec<(u32, Found)> = vec![];
    for l in libraries {
        for f in std::fs::read_dir(l.join("steamapps")).into_iter().flatten().flatten() {
            let name = f.file_name().to_string_lossy().to_lowercase();
            let Some(id) = name.strip_prefix("appmanifest_").and_then(|n| n.strip_suffix(".acf")).and_then(|n| n.parse::<u32>().ok()) else { continue };
            let Ok(text) = std::fs::read_to_string(f.path()) else { continue };
            let v = vdf(&text);
            let m = &v["appstate"];
            let dir = l.join("steamapps/common").join(m["installdir"].as_str().unwrap_or("?"));
            // 4 means fully installed. Anything less is still downloading.
            if number(&m["stateflags"]).is_none_or(|s| s & 4 == 0) || !dir.is_dir() || out.iter().any(|o| o.0 == id) {
                continue;
            }
            let app = id.to_string();
            out.push((id, Found {
                target: format!("steam://rungameid/{id}"),
                title: m["name"].as_str().unwrap_or("Untitled").into(),
                from: "Steam",
                // Only there when Steam made a shortcut. Without it or a picture, the name has to do.
                icon: format!(r"shell:AppsFolder\steam://rungameid/{id}"),
                art: steam_art(root, user.as_deref(), &app),
                last: number(&m["lastplayed"]).or_else(|| number(&played[&app]["lastplayed"])),
                minutes: number(&played[&app]["playtime"]),
                ..Default::default()
            }));
        }
    }
    let want: HashSet<u32> = out.iter().map(|o| o.0).collect();
    let mut kinds = HashMap::new();
    for f in std::fs::read_dir(root.join("appcache/appinfo")).into_iter().flatten().flatten() {
        if let Ok(b) = std::fs::read(f.path()) {
            kinds_in(&b, &want, &mut kinds);
        }
    }
    for (id, f) in &mut out {
        // Steam's own parts, for when its files are in a shape this does not know.
        f.program = kinds.get(id).map_or([228980, 250820, 431960].contains(id), |k| !["game", "demo", "beta", "mod"].contains(&k.as_str()));
    }
    // Shared files that games need are nothing anyone would start.
    out.into_iter().filter(|o| o.0 != 228980).map(|o| o.1).collect()
}

// The others -------------------------------------------------------------------------------------------------

fn from_start_menu(links: &[homes::Link]) -> Vec<Found> {
    links
        .iter()
        .filter_map(|l| {
            let riot = l.args.contains("--launch-product=");
            if (!riot && l.title != "Roblox Player") || !Path::new(&l.exe).is_file() {
                return None;
            }
            Some(Found { target: l.path.clone(), title: if riot { l.title.clone() } else { "Roblox".into() }, from: if riot { "Riot" } else { "Roblox" }, icon: l.path.clone(), exe: (!riot).then(|| l.exe.clone()), ..Default::default() })
        })
        .collect()
}

fn scan() -> Vec<Found> {
    let mut out = steam(&crate::live_wallpaper::steam_libraries());
    out.extend(homes::epic_games(&homes::manifests()).into_iter().map(|g| Found { target: g.target, title: g.title, from: "Epic", icon: g.exe, ..Default::default() }));
    let links = homes::links(Duration::from_secs(60));
    for f in from_start_menu(&links) {
        if !out.iter().any(|o| o.title == f.title && o.from == f.from) {
            out.push(f);
        }
    }
    out
}

static FOUND: Mutex<Option<(Instant, Arc<Vec<Found>>)>> = Mutex::new(None);
fn found(age: Duration) -> Arc<Vec<Found>> {
    let mut f = FOUND.lock();
    match &*f {
        Some((t, v)) if t.elapsed() < age => v.clone(),
        _ => {
            let v = Arc::new(scan());
            *f = Some((Instant::now(), v.clone()));
            v
        }
    }
}

// Together ---------------------------------------------------------------------------------------------------

fn is_running(f: &Found, r: &Running) -> bool {
    let same = |a: Option<&str>, b: Option<&str>| matches!((a, b), (Some(a), Some(b)) if a.eq_ignore_ascii_case(b));
    let home = r.home.as_ref();
    same(Some(&f.target), home.map(|h| h.target.as_str())) || same(f.exe.as_deref(), Some(&r.exe)) || same(f.exe.as_deref(), home.and_then(|h| h.exe.as_deref())) || same(f.aumid.as_deref(), r.aumid.as_deref())
}

/// Favourites first, then what was played last.
fn together(found: &[Found], records: &[Value], running: &[Running]) -> Vec<Game> {
    let mut all: Vec<(Found, bool)> = found.iter().map(|f| (f.clone(), false)).collect();
    for r in records.iter().filter(|r| r["added"] == true) {
        let s = |k: &str| r[k].as_str().map(String::from);
        let Some(target) = s("target") else { continue };
        if !all.iter().any(|(f, _)| f.target.eq_ignore_ascii_case(&target)) {
            all.push((Found { icon: s("icon").unwrap_or_else(|| target.clone()), title: s("title").unwrap_or_else(|| dock::stem(&target)), from: "Added", exe: s("exe"), aumid: s("aumid"), target, ..Default::default() }, true));
        }
    }
    let mut out: Vec<Game> = all
        .into_iter()
        .map(|(f, added)| {
            let id = id_of(&f.target);
            let r = records.iter().find(|r| r["id"] == id.as_str()).unwrap_or(&Value::Null);
            let own = r["minutes"].as_i64().filter(|m| *m > 0);
            Game {
                title: f.title.clone(),
                from: f.from,
                last: f.last.max(r["last"].as_i64()),
                minutes: f.minutes.or(own),
                counted: f.minutes.is_none() && own.is_some(),
                favourite: r["favourite"] == true,
                hidden: r["hidden"].as_bool().unwrap_or(f.program),
                added,
                running: running.iter().any(|x| is_running(&f, x)),
                id,
                found: f,
            }
        })
        .collect();
    out.sort_by_cached_key(|g| (!g.running, !g.favourite, -g.last.unwrap_or(0), g.title.to_lowercase()));
    out
}

fn list(store: &Store, age: Duration) -> Res<Vec<Game>> {
    Ok(together(&found(age), &store.records(KIND)?, &dock::dock_running()))
}
fn one(store: &Store, id: &str) -> Res<Game> {
    list(store, Duration::from_secs(600))?.into_iter().find(|g| g.id == id).ok_or_else(|| "That game is no longer installed.".into())
}
fn note(store: &Store, id: &str, change: impl FnOnce(&mut Value)) -> Res<()> {
    let mut r = store.records(KIND)?.into_iter().find(|r| r["id"] == id).unwrap_or_else(|| json!({}));
    change(&mut r);
    if let Some(o) = r.as_object_mut() {
        o.remove("id");
    }
    store.put_record(KIND, id, &r)
}
fn tell(app: &AppHandle) {
    let _ = app.emit("games:changed", ());
}

/// Called when the open windows change. Notes when a game starts and stops.
pub fn watch(app: &AppHandle, running: &[Running]) {
    static SEEN: Mutex<Option<Vec<String>>> = Mutex::new(None);
    static SINCE: Mutex<Option<HashMap<String, i64>>> = Mutex::new(None);
    // Titles change all the time. Only programs coming and going matter here.
    let keys: Vec<String> = running.iter().map(|r| r.key.clone()).collect();
    if SEEN.lock().replace(keys.clone()).is_some_and(|k| k == keys) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let mut since = SINCE.lock();
        let since = since.get_or_insert_default();
        let store = app.state::<Store>();
        let Ok(games) = list(&store, Duration::from_secs(600)) else { return };
        let mut changed = false;
        for g in games.iter().filter(|g| !g.found.program) {
            if g.running == since.contains_key(&g.id) {
                continue;
            }
            let at = now();
            let began = if g.running { since.insert(g.id.clone(), at).or(Some(at)) } else { since.remove(&g.id) };
            let played = (at - began.unwrap_or(at)) / 60;
            let r = note(&store, &g.id, |r| {
                r["last"] = json!(at);
                if g.found.minutes.is_none() && played > 0 {
                    r["minutes"] = json!(r["minutes"].as_i64().unwrap_or(0) + played);
                }
            });
            if let Err(e) = r {
                eprintln!("[games] {e}");
            }
            changed = true;
        }
        if changed {
            // Steam writes its own figures a moment after a game closes.
            *FOUND.lock() = None;
            tell(&app);
        }
    });
}

#[tauri::command(async)]
pub fn games_list(store: State<Store>) -> Res<Vec<Game>> {
    list(&store, Duration::from_secs(20))
}

#[derive(Serialize)]
pub struct Cover {
    file: String,
    /// An icon rather than a picture made to fill the space.
    icon: bool,
}

/// Copied into AURA's own folder, the only place its windows may read from.
#[tauri::command(async)]
pub fn game_cover(app: AppHandle, store: State<Store>, id: String) -> Res<Cover> {
    let f = one(&store, &id)?.found;
    if let Some(src) = f.art {
        let stamp = std::fs::metadata(&src).and_then(|m| m.modified()).ok();
        let out = wallpaper::data_dir(&app, "covers")?.join(format!("{}.jpg", hash(&format!("{}{stamp:?}", src.display()))));
        if !out.exists() {
            let img = wallpaper::open_image(&src)?;
            let fit = if img.height() > img.width() { "fill" } else { "fit" };
            wallpaper::save_jpeg(&wallpaper::compose(&img, 300, 450, fit, (0.5, 0.5), 1.0), &out, 88)?;
        }
        return Ok(Cover { file: out.to_string_lossy().into(), icon: false });
    }
    Ok(Cover { file: dock::icon_for(app, f.icon)?, icon: true })
}

/// Starts a game, or goes to it when it is already open.
#[tauri::command(async)]
pub fn game_play(app: AppHandle, store: State<Store>, id: String) -> Res<()> {
    let g = one(&store, &id)?;
    if let Some(w) = dock::dock_running().iter().find(|r| is_running(&g.found, r)).and_then(|r| r.windows.first().map(|w| w.hwnd)) {
        return dock::window_front(w);
    }
    if !hands_off(&format!("play {}", g.found.target)) {
        dock::open_uri(&g.found.target)?;
    }
    note(&store, &id, |r| r["last"] = json!(now()))?;
    tell(&app);
    Ok(())
}

#[tauri::command(async)]
pub fn game_set(app: AppHandle, store: State<Store>, id: String, hidden: Option<bool>, favourite: Option<bool>) -> Res<()> {
    one(&store, &id)?;
    note(&store, &id, |r| {
        for (k, v) in [("hidden", hidden), ("favourite", favourite)] {
            if let Some(v) = v {
                r[k] = json!(v);
            }
        }
    })?;
    tell(&app);
    Ok(())
}

/// Adds a program or a file to the games. One that is there already, but hidden, is shown again.
#[tauri::command(async)]
pub fn game_add(app: AppHandle, store: State<Store>, target: String, title: String) -> Res<()> {
    let listed = target.starts_with(r"shell:AppsFolder\") && dock::apps_list()?.iter().any(|a| a.target == target);
    if !listed && !Path::new(&target).is_file() {
        return Err("That file does not exist.".into());
    }
    let i = dock::pin_for(&target, &title);
    let goal = i["target"].as_str().ok_or("no target")?.to_string();
    let id = id_of(&goal);
    let known = found(Duration::from_secs(20)).iter().any(|f| f.target.eq_ignore_ascii_case(&goal));
    note(&store, &id, |r| {
        r["hidden"] = json!(false);
        if !known {
            *r = json!({"added": true, "hidden": false, "target": goal, "title": i["title"], "exe": i["exe"], "aumid": i["aumid"], "icon": i["icon"].as_str().unwrap_or(&goal)});
        }
    })?;
    tell(&app);
    Ok(())
}

/// Takes an added one off the list. Nothing is uninstalled.
#[tauri::command(async)]
pub fn game_remove(app: AppHandle, store: State<Store>, id: String) -> Res<()> {
    if !one(&store, &id)?.added {
        return Err("Only games you added can be removed. Others can be hidden.".into());
    }
    store.delete_record(KIND, &id)?;
    tell(&app);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn steams_text_files_are_read() {
        let v = vdf("\"Root\"\n{\n\t\"Name\"\t\t\"A \\\"B\\\" C:\\\\D\"\n\t\"Apps\"\n\t{\n\t\t\"12\"\n\t\t{\n\t\t\t\"Playtime\"\t\t\"90\"\n\t\t}\n\t}\n\t\"Last\" \"x\"\n}");
        assert_eq!(v, json!({"root": {"name": "A \"B\" C:\\D", "apps": {"12": {"playtime": "90"}}, "last": "x"}}));
        // Cut off in the middle, as while Steam is writing it.
        assert!(vdf("\"Root\" { \"a\" \"b").is_object());
        assert!(vdf("} } \"a\"").is_object());
    }

    /// One app file, in Steam's own layout.
    fn app_file(apps: &[(u32, &str)]) -> Vec<u8> {
        let n = |v: usize| (v as u32).to_le_bytes();
        let names = b"appinfo\0common\0type\0name\0id\0";
        let (mut index, mut data) = (vec![], vec![]);
        for (id, kind) in apps {
            let start = data.len();
            data.extend([7u8; 20]);
            let mut put = |what: u8, key: usize, v: &[u8]| {
                data.push(what);
                data.extend(n(key));
                data.extend(v);
            };
            put(0, 0, b"");
            put(2, 4, &id.to_le_bytes());
            put(1, 2, b"decoy\0");
            put(0, 1, b"");
            put(1, 3, b"Some name\0");
            put(1, 2, format!("{kind}\0").as_bytes());
            data.extend([8, 8, 8]);
            index.extend(id.to_le_bytes());
            index.extend(n(start));
            index.extend(n(data.len() - start));
            index.extend([0u8; 68]);
        }
        let mut f = vec![];
        for v in [0x0756_442a, 1, 0, 256, apps.len(), index.len(), 5, names.len(), data.len(), 0, 0] {
            f.extend(n(v));
        }
        f.extend(index);
        f.extend(names);
        f.extend(data);
        f
    }

    #[test]
    fn programs_are_told_from_games() {
        let f = app_file(&[(5, "Game"), (6, "Application"), (7, "Tool")]);
        let mut out = HashMap::new();
        kinds_in(&f, &HashSet::from([5, 6]), &mut out);
        assert_eq!(out, HashMap::from([(5, "game".into()), (6, "application".into())]));
        // A file that is damaged or cut short gives less, never a crash.
        for cut in 0..f.len() {
            kinds_in(&f[..cut], &HashSet::from([5, 6, 7]), &mut HashMap::new());
        }
        for at in 0..f.len() {
            let mut bad = f.clone();
            bad[at] = 0xff;
            kinds_in(&bad, &HashSet::from([5, 6, 7]), &mut HashMap::new());
        }
    }

    #[test]
    fn a_steam_library_is_read() {
        let d = std::env::temp_dir().join(format!("aura-games-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let put = |p: &str, b: &[u8]| {
            let p = d.join(p);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(p, b).unwrap();
        };
        let manifest = |id: u32, name: &str, flags: u32, last: u32| {
            put(&format!("steamapps/appmanifest_{id}.acf"), format!("\"AppState\" {{ \"name\" \"{name}\" \"installdir\" \"g{id}\" \"StateFlags\" \"{flags}\" \"LastPlayed\" \"{last}\" }}").as_bytes());
            std::fs::create_dir_all(d.join(format!("steamapps/common/g{id}"))).unwrap();
        };
        manifest(5, "Played", 4, 900);
        manifest(6, "Painter", 4, 0);
        manifest(8, "Downloading", 1026, 0);
        manifest(9, "Fresh", 6, 0);
        put("appcache/appinfo/appinfo_00.vdf", &app_file(&[(5, "Game"), (6, "Application")]));
        put("appcache/librarycache/5/abc/library_600x900.jpg", b"");
        put("appcache/librarycache/9/header.jpg", b"");
        put("userdata/1/config/localconfig.vdf", b"\"UserLocalConfigStore\" { \"Software\" { \"Valve\" { \"Steam\" { \"apps\" { \"5\" { \"LastPlayed\" \"800\" \"Playtime\" \"90\" } } } } } }");
        let mut all = steam(&[d.clone()]);
        all.sort_by(|a, b| a.title.cmp(&b.title));
        let short: Vec<_> = all.iter().map(|f| (f.title.as_str(), f.last, f.minutes, f.program, f.art.as_ref().map(|a| a.file_name().unwrap().to_string_lossy().to_string()))).collect();
        assert_eq!(short, [("Fresh", None, None, false, Some("header.jpg".into())), ("Painter", None, None, true, None), ("Played", Some(900), Some(90), false, Some("library_600x900.jpg".into()))]);
        put("userdata/1/config/grid/5p.png", b"");
        assert!(steam(&[d.clone()]).iter().any(|f| f.art.as_ref().is_some_and(|a| a.ends_with("5p.png"))));
        std::fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn the_list_puts_favourites_and_recent_games_first() {
        let f = |t: &str, last: Option<i64>, program: bool| Found { target: format!("steam://rungameid/{t}"), title: t.into(), from: "Steam", last, program, ..Default::default() };
        let id = |t: &str| id_of(&format!("steam://rungameid/{t}"));
        let found = [f("old", Some(1), false), f("new", Some(5), false), f("never", None, false), f("tool", Some(9), true), f("loved", None, false)];
        let records = [
            json!({"id": id("loved"), "favourite": true}),
            json!({"id": id("old"), "last": 3, "minutes": 40}),
            json!({"id": id_of(r"C:\g.exe"), "added": true, "target": r"C:\g.exe", "title": "Mine", "exe": r"C:\g.exe"}),
            json!({"id": id("gone"), "last": 99}),
        ];
        let run = Running { key: "k".into(), name: "x".into(), exe: r"c:\G.EXE".into(), aumid: None, home: None, windows: vec![], active: false };
        let all = together(&found, &records, &[run]);
        assert_eq!(all.iter().map(|g| g.title.as_str()).collect::<Vec<_>>(), ["Mine", "loved", "tool", "new", "old", "never"]);
        assert!(all[0].running && all[0].added && all[2].hidden && !all[3].hidden);
        assert_eq!((all[4].last, all[4].minutes, all[4].counted), (Some(3), Some(40), true));
    }

    /// Lists this PC's games. Starts nothing and changes nothing.
    #[test]
    #[ignore]
    fn on_this_pc() {
        let t = Instant::now();
        let all = scan();
        println!("{} in {:?}", all.len(), t.elapsed());
        for f in all {
            println!("{:8} {:32} program={} last={:?} minutes={:?} art={:?}", f.from, f.title, f.program, f.last, f.minutes, f.art.and_then(|a| a.file_name().map(|n| n.to_string_lossy().to_string())));
        }
    }
}
