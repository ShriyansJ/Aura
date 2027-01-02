//! A copy of what you made in AURA, once a day: settings, widgets, notes, tasks, plans, boards and drawings.
//! Kept beside AURA's data folder rather than in it, so losing one does not lose the other. What is private and
//! of no use later stays out: sign-ins, clipboard, notifications and lyrics.

use crate::shell;
use crate::store::{err, Res, Store};
use crate::system::hands_off;
use parking_lot::Mutex;
use rusqlite::{Connection, OpenFlags};
use serde::Serialize;
use serde_json::Value;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};
use windows::Win32::System::SystemInformation::GetLocalTime;
use windows::Win32::System::Threading::{GetCurrentThread, SetThreadPriority, THREAD_MODE_BACKGROUND_BEGIN};

/// Left out of every copy. The last holds the Windows settings to put back, which belong to now and not to then.
const PRIVATE: [&str; 5] = ["secrets", "clips", "notes", "lyrics", "system_backup"];
/// Put back by a restore.
const MINE: [&str; 6] = ["settings", "records", "log", "wallpapers", "canvases", "notify_apps"];
/// Pictures AURA keeps its own copies of.
const FOLDERS: [&str; 4] = ["media", "media/t", "photos", "wallpapers"];
/// An imported video can be fetched again and would dwarf everything else.
const LARGEST: u64 = 60_000_000;
const DAY: u64 = 86_400;

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Copy {
    /// Its file name, which is also how a page refers to it.
    id: String,
    /// Unix time in seconds.
    at: u64,
    size: u64,
    /// "daily", "manual" or "before" (made just before something large changed).
    why: String,
}

#[derive(Serialize, Clone)]
pub struct State {
    copies: Vec<Copy>,
    folder: String,
    problem: Option<String>,
}

static BUSY: Mutex<()> = Mutex::new(());
static PROBLEM: Mutex<Option<String>> = Mutex::new(None);

fn places(app: &AppHandle) -> Res<(PathBuf, PathBuf)> {
    let data = app.path().app_local_data_dir().map_err(err)?;
    let name = format!("{}.backups", data.file_name().ok_or("no data folder")?.to_string_lossy());
    Ok((data.with_file_name(name), data))
}

fn secs(t: SystemTime) -> u64 {
    t.duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

/// Newest first. Anything AURA did not name is not AURA's to list, and never deleted.
fn list(dir: &Path) -> Vec<Copy> {
    let mut out: Vec<Copy> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let id = e.file_name().into_string().ok()?;
            let why = id.strip_prefix("aura ")?.strip_suffix(".db")?.rsplit(' ').next()?.to_string();
            let m = e.metadata().ok().filter(|m| m.is_file() && ["daily", "manual", "before"].contains(&why.as_str()))?;
            Some(Copy { at: secs(m.modified().ok()?), size: m.len(), id, why })
        })
        .collect();
    out.sort_by(|a, b| b.at.cmp(&a.at).then(b.id.cmp(&a.id)));
    out
}

/// Which copies have had their time: daily ones stay for a week, then one a week for a month. Of the others, the last five.
fn old(copies: &[Copy]) -> Vec<String> {
    let (mut days, mut weeks, mut others) = (vec![], vec![], vec![]);
    let mut gone = vec![];
    for c in copies {
        let (d, w) = (c.at / DAY, c.at / DAY / 7);
        let keep = if c.why != "daily" {
            others.push(&c.why);
            others.iter().filter(|o| **o == &c.why).count() <= 5
        } else if days.contains(&d) {
            false
        } else if days.len() < 7 {
            days.push(d);
            true
        } else if weeks.len() < 4 && !weeks.contains(&w) {
            weeks.push(w);
            true
        } else {
            false
        };
        if !keep {
            gone.push(c.id.clone());
        }
    }
    gone
}

fn sound(db: &Connection) -> bool {
    db.query_row("PRAGMA quick_check(1)", [], |r| r.get::<_, String>(0)).is_ok_and(|s| s == "ok")
}

/// Writes one copy, checked before it gets its name.
fn write(store: &Store, to: &Path) -> Res<()> {
    let part = to.with_extension("part");
    let _ = std::fs::remove_file(&part);
    store.db.lock().execute("VACUUM INTO ?1", [part.to_string_lossy()]).map_err(err)?;
    {
        let db = Connection::open(&part).map_err(err)?;
        for t in PRIVATE {
            db.execute(&format!("DELETE FROM {t}"), []).map_err(err)?;
        }
        // So that what was deleted is really gone from the file.
        db.execute_batch("VACUUM").map_err(err)?;
        if !sound(&db) {
            return Err("The copy did not come out right.".into());
        }
    }
    std::fs::rename(&part, to).map_err(err)
}

/// Copies files the other side lacks. Names are made from their contents, so an existing one is the same file.
fn fill(from: &Path, to: &Path) -> Res<()> {
    for f in FOLDERS {
        let Ok(entries) = std::fs::read_dir(from.join(f)) else { continue };
        for e in entries.flatten() {
            let (Ok(m), at) = (e.metadata(), to.join(f).join(e.file_name())) else { continue };
            if !m.is_file() || m.len() > LARGEST || at.metadata().is_ok_and(|a| a.len() == m.len()) {
                continue;
            }
            std::fs::create_dir_all(to.join(f)).map_err(err)?;
            let part = at.with_extension("part");
            std::fs::copy(e.path(), &part).and_then(|_| std::fs::rename(&part, &at)).map_err(err)?;
        }
    }
    Ok(())
}

/// Everything a copy mentions, to tell which pictures are still wanted.
fn mentions(db: &Path) -> Res<String> {
    let db = Connection::open_with_flags(db, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(err)?;
    let mut q = db.prepare("SELECT json FROM records UNION ALL SELECT doc FROM canvases UNION ALL SELECT json FROM settings UNION ALL SELECT id || coalesce(path,'') FROM wallpapers").map_err(err)?;
    let rows = q.query_map([], |r| r.get::<_, String>(0)).map_err(err)?;
    Ok(rows.collect::<Result<Vec<_>, _>>().map_err(err)?.concat())
}

/// Drops copied pictures that AURA no longer has and no kept copy mentions.
fn prune(dir: &Path, live: &Path) -> Res<()> {
    let mut gone = vec![];
    for f in FOLDERS {
        for e in std::fs::read_dir(dir.join(f)).into_iter().flatten().flatten() {
            if e.path().is_file() && !live.join(f).join(e.file_name()).exists() {
                gone.push(e.path());
            }
        }
    }
    if gone.is_empty() {
        return Ok(());
    }
    let mut used = String::new();
    for c in list(dir) {
        used += &mentions(&dir.join(&c.id))?;
    }
    for p in gone {
        if p.file_stem().is_some_and(|s| !used.contains(&*s.to_string_lossy())) {
            let _ = std::fs::remove_file(p);
        }
    }
    Ok(())
}

fn make_in(store: &Store, dir: &Path, data: &Path, why: &str) -> Res<Copy> {
    let _one = BUSY.lock();
    std::fs::create_dir_all(dir).map_err(err)?;
    let t = unsafe { GetLocalTime() };
    let id = format!("aura {:04}-{:02}-{:02} {:02}-{:02}-{:02}-{:03} {why}.db", t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute, t.wSecond, t.wMilliseconds);
    fill(data, dir)?;
    write(store, &dir.join(&id))?;
    for name in old(&list(dir)) {
        let _ = std::fs::remove_file(dir.join(name));
    }
    prune(dir, data)?;
    list(dir).into_iter().find(|c| c.id == id).ok_or("The copy did not arrive.".into())
}

/// Makes one now, and remembers what went wrong for settings to show.
pub fn make(app: &AppHandle, why: &str) -> Res<()> {
    let (dir, data) = places(app)?;
    let r = make_in(&app.state::<Store>(), &dir, &data, why);
    *PROBLEM.lock() = r.as_ref().err().cloned();
    let _ = app.emit("backup:changed", state(app));
    r.map(drop)
}

/// Before something large. Not being able to copy must not stop what the user asked for.
pub fn before(app: &AppHandle) {
    if let Err(e) = make(app, "before") {
        eprintln!("[backup] {e}");
    }
}

/// Puts the contents of a copy in place of what is there. Columns are matched by name, as versions differ.
fn bring_back(store: &Store, from: &Path) -> Res<()> {
    let check = Connection::open_with_flags(from, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(err)?;
    let version = |db: &Connection| db.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0)).map_err(err);
    if !sound(&check) {
        return Err("That backup is damaged, so nothing was changed.".into());
    }
    let theirs = version(&check)?;
    drop(check);
    let mut db = store.db.lock();
    if theirs > version(&db)? {
        return Err("That backup comes from a newer AURA. Update first.".into());
    }
    db.execute("ATTACH ?1 AS old", [from.to_string_lossy()]).map_err(err)?;
    let result = (|| {
        let tx = db.transaction().map_err(err)?;
        for t in MINE {
            let names = |schema: &str| -> Res<Vec<String>> {
                let mut q = tx.prepare(&format!("PRAGMA {schema}.table_info({t})")).map_err(err)?;
                let rows = q.query_map([], |r| r.get(1)).map_err(err)?;
                rows.collect::<Result<_, _>>().map_err(err)
            };
            let (ours, theirs) = (names("main")?, names("old")?);
            if theirs.is_empty() {
                continue; // That version did not have it yet.
            }
            let cols = ours.into_iter().filter(|c| theirs.contains(c)).map(|c| format!("\"{c}\"")).collect::<Vec<_>>().join(",");
            tx.execute_batch(&format!("DELETE FROM main.{t}; INSERT INTO main.{t}({cols}) SELECT {cols} FROM old.{t};")).map_err(err)?;
        }
        tx.commit().map_err(err)
    })();
    let _ = db.execute_batch("DETACH old");
    result
}

fn state(app: &AppHandle) -> State {
    let dir = places(app).map(|p| p.0).unwrap_or_default();
    State { copies: list(&dir), folder: dir.to_string_lossy().into(), problem: PROBLEM.lock().clone() }
}

/// A day has passed since the last daily one, give or take.
fn due(copies: &[Copy], now: u64) -> bool {
    copies.iter().find(|c| c.why == "daily").is_none_or(|c| now.saturating_sub(c.at) > 20 * 3600 || c.at > now + DAY)
}

pub fn start(app: AppHandle) {
    if crate::system::testing() {
        return; // Tests make theirs when they mean to.
    }
    std::thread::spawn(move || {
        unsafe { let _ = SetThreadPriority(GetCurrentThread(), THREAD_MODE_BACKGROUND_BEGIN); }
        std::thread::sleep(Duration::from_secs(240));
        loop {
            let on = app.state::<Store>().flag("/general/backups") && shell::shell_state().fullscreen.is_none();
            if on && places(&app).is_ok_and(|(dir, _)| due(&list(&dir), secs(SystemTime::now()))) {
                if let Err(e) = make(&app, "daily") {
                    eprintln!("[backup] {e}");
                }
            }
            std::thread::sleep(Duration::from_secs(1800));
        }
    });
}

#[tauri::command(async)]
pub fn backup_state(app: AppHandle) -> State {
    state(&app)
}

#[tauri::command(async)]
pub fn backup_now(app: AppHandle) -> Res<()> {
    make(&app, "manual")
}

#[tauri::command(async)]
pub fn backup_open(app: AppHandle) -> Res<()> {
    let (dir, _) = places(&app)?;
    std::fs::create_dir_all(&dir).map_err(err)?;
    if hands_off("open backups") { Ok(()) } else { crate::dock::open_uri(&dir.to_string_lossy()) }
}

#[tauri::command(async)]
pub fn backup_restore(app: AppHandle, id: String) -> Res<()> {
    let (dir, data) = places(&app)?;
    let c = list(&dir).into_iter().find(|c| c.id == id).ok_or("That backup is no longer there.")?;
    // What is here now is kept first, so this can be undone. Without that copy nothing is replaced.
    make(&app, "before")?;
    if !dir.join(&c.id).exists() {
        return Err("That backup is no longer there.".into());
    }
    let store = app.state::<Store>();
    let before = store.settings();
    let kinds = |s: &Store| -> Res<HashSet<String>> {
        let db = s.db.lock();
        let mut q = db.prepare("SELECT DISTINCT kind FROM records").map_err(err)?;
        let rows = q.query_map([], |r| r.get(0)).map_err(err)?;
        rows.collect::<Result<_, _>>().map_err(err)
    };
    let mut changed = kinds(&store)?;
    bring_back(&store, &dir.join(&c.id))?;
    fill(&dir, &data)?;
    store.reload()?;
    changed.extend(kinds(&store)?);
    for k in changed {
        crate::store::changed(&app, k)?;
    }
    for k in ["habit", "water", "focus", "active", "feed", "pet"] {
        app.emit("log:changed", k).map_err(err)?;
    }
    let _ = app.emit("notify:apps", Value::Null);
    crate::settings_changed(&app, &before, &store.settings())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn copy(day: u64, why: &str) -> Copy {
        Copy { id: format!("{day} {why}"), at: day * DAY + 100, size: 1, why: why.into() }
    }

    #[test]
    fn keeps_a_week_of_days_then_a_month_of_weeks() {
        let mut all: Vec<Copy> = (1000..1060).rev().map(|d| copy(d, "daily")).collect();
        all.extend((1000..1010).rev().map(|d| copy(d, "before")));
        let gone = old(&all);
        let kept: Vec<_> = all.iter().filter(|c| !gone.contains(&c.id)).collect();
        assert_eq!(kept.iter().filter(|c| c.why == "daily").count(), 11);
        assert_eq!(kept.iter().filter(|c| c.why == "before").count(), 5);
        assert!((1053..1060).all(|d| kept.contains(&&copy(d, "daily"))));
        // Day after day, the older ones really do survive long enough to become weekly.
        let mut have: Vec<Copy> = vec![];
        for d in 2000..2100 {
            have.insert(0, copy(d, "daily"));
            let gone = old(&have);
            have.retain(|c| !gone.contains(&c.id));
        }
        let oldest = have.last().unwrap().at / DAY;
        assert!(have.len() == 11 && 2099 - oldest >= 21, "{have:?}");
    }

    #[test]
    fn is_due_once_a_day() {
        let now = 1000 * DAY;
        let at = |h: u64| vec![Copy { at: now - h * 3600, ..copy(1, "daily") }];
        assert!(due(&[], now) && due(&at(21), now) && !due(&at(3), now));
        assert!(due(&[Copy { at: now - 60, ..copy(1, "manual") }], now));
    }

    #[test]
    fn a_copy_leaves_out_what_is_private_and_comes_back_whole() {
        let root = std::env::temp_dir().join(format!("aura-backup-{}", std::process::id()));
        let (data, dir) = (root.join("data"), root.join("data.backups"));
        std::fs::create_dir_all(data.join("media/t")).unwrap();
        let s = Store::open(&data.join("aura.db")).unwrap();
        s.patch(&json!({"dock": {"gap": 3}})).unwrap();
        s.put_record("task", "one", &json!({"text": "water the plants"})).unwrap();
        s.put_record("pin", "pic", &json!({"file": "abc123.jpg"})).unwrap();
        s.backup_once("taskbar", "7").unwrap();
        s.lyrics_keep("song", Some("hush hush"), None, false).unwrap();
        s.secret_keep("discord", Some(&json!("token"))).unwrap();
        std::fs::write(data.join("media/abc123.jpg"), b"picture").unwrap();
        std::fs::write(data.join("media/unused.jpg"), b"nothing").unwrap();
        let c = make_in(&s, &dir, &data, "daily").unwrap();
        let raw = std::fs::read(dir.join(&c.id)).unwrap();
        let has = |t: &str| raw.windows(t.len()).any(|w| w == t.as_bytes());
        assert!(has("water the plants") && !has("hush hush"), "private things must not be in the file");

        // Lose everything, then bring it back.
        s.patch(&json!({"dock": {"gap": 20}})).unwrap();
        s.db.lock().execute("DELETE FROM records", []).unwrap();
        s.put_record("task", "two", &json!({"text": "later"})).unwrap();
        std::fs::remove_file(data.join("media/abc123.jpg")).unwrap();
        std::fs::remove_file(data.join("media/unused.jpg")).unwrap();
        make_in(&s, &dir, &data, "before").unwrap();
        assert!(dir.join("media/abc123.jpg").exists(), "a kept copy still mentions it");
        assert!(!dir.join("media/unused.jpg").exists());
        bring_back(&s, &dir.join(&c.id)).unwrap();
        fill(&dir, &data).unwrap();
        s.reload().unwrap();
        assert_eq!(s.get("/dock/gap"), json!(3));
        assert_eq!(s.records("task").unwrap(), vec![json!({"id": "one", "text": "water the plants"})]);
        assert!(data.join("media/abc123.jpg").exists());
        // What belongs to now is left alone.
        assert_eq!(s.backup("taskbar").as_deref(), Some("7"));
        assert_eq!(s.secret("discord"), Some(json!("token")));

        // A damaged file changes nothing, and files AURA did not make are never listed.
        std::fs::write(dir.join("aura 2020-01-01 00-00-00-000 daily.db"), b"rubbish").unwrap();
        assert!(bring_back(&s, &dir.join("aura 2020-01-01 00-00-00-000 daily.db")).is_err());
        assert_eq!(s.get("/dock/gap"), json!(3));
        std::fs::write(dir.join("my notes.db"), b"mine").unwrap();
        assert!(list(&dir).iter().all(|c| c.id != "my notes.db"));
        drop(s);
        std::fs::remove_dir_all(root).unwrap();
    }
}
