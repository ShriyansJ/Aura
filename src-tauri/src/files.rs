//! File search. Names are kept in an index of their own (`files.db`), built once in the background at low priority
//! and then kept current by change notifications, so a search never walks the drives.
//!
//! Everything goes through `sync_dir`, which makes one folder's rows match the folder. The first build, the check
//! after a restart and live changes differ only in which folders they pass to it.

use crate::monitors::{hash, wide};
use crate::store::{err, Res, Store};
use crate::wallpaper::Com;
use crate::{clipboard, dock};
use parking_lot::Mutex;
use rusqlite::{params, params_from_iter, Connection, InterruptHandle, OptionalExtension};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::os::windows::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::Arc;
use std::time::{Duration, Instant, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State};
use windows::core::PCWSTR;
use windows::Win32::Foundation::{CloseHandle, HANDLE};
use windows::Win32::Storage::FileSystem::*;
use windows::Win32::System::Threading::{GetCurrentThread, SetThreadPriority, THREAD_MODE_BACKGROUND_BEGIN};
use windows::Win32::UI::Shell::{ILCreateFromPathW, ILFree, SHOpenFolderAndSelectItems, SIIGBF_BIGGERSIZEOK, SIIGBF_ICONONLY, SIIGBF_THUMBNAILONLY};

const FOLDER: i64 = 1;
const KINDS: [(&str, i64, &[&str]); 4] = [
    ("pictures", 2, &["jpg", "jpeg", "png", "gif", "webp", "bmp", "heic", "heif", "avif", "tif", "tiff", "svg", "ico", "psd", "raw", "cr2", "cr3", "nef", "arw", "dng", "jfif"]),
    ("videos", 3, &["mp4", "mkv", "mov", "avi", "webm", "wmv", "m4v", "flv", "mpg", "mpeg", "m2ts", "3gp"]),
    ("music", 4, &["mp3", "flac", "wav", "m4a", "ogg", "opus", "aac", "wma", "aiff", "mid"]),
    ("documents", 5, &["pdf", "doc", "docx", "odt", "rtf", "txt", "md", "xls", "xlsx", "ods", "csv", "ppt", "pptx", "odp", "epub", "pages", "numbers", "key", "one"]),
];

fn kind_of(name: &str) -> i64 {
    let ext = name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default();
    KINDS.iter().find(|k| k.2.contains(&ext.as_str())).map_or(0, |k| k.1)
}

/// What is left out.
#[derive(Clone, PartialEq, Default, Debug)]
struct Rules {
    roots: Vec<PathBuf>,
    /// Include Windows, program data and the folders apps keep for themselves.
    system: bool,
    skip: Vec<String>,
}

impl Rules {
    fn read(store: &Store, own: &Path) -> Self {
        let list = |k: &str| store.get(k).as_array().into_iter().flatten().filter_map(|v| v.as_str()).map(|s| s.trim_end_matches('\\').to_lowercase()).collect::<Vec<_>>();
        let mut skip = list("/files/skip");
        // Writing the index would otherwise be a change to index.
        skip.push(own.to_string_lossy().to_lowercase());
        Rules { roots: roots(), system: store.flag("/files/system"), skip }
    }

    fn leaves_out(&self, path: &Path) -> bool {
        let low = path.to_string_lossy().to_lowercase();
        if self.skip.iter().any(|s| low == *s || (low.starts_with(s.as_str()) && low.as_bytes().get(s.len()) == Some(&b'\\'))) {
            return true;
        }
        low.split('\\').enumerate().any(|(i, part)| match part {
            "$recycle.bin" | "system volume information" | "$winreagent" => true,
            _ if self.system => false,
            "windows" | "programdata" | "perflogs" | "recovery" | "windows.old" => i == 1,
            "appdata" | "node_modules" | ".git" | "__pycache__" => true,
            _ => false,
        })
    }
}

/// Fixed drives. Removable and network drives come and go, and can be slow.
fn roots() -> Vec<PathBuf> {
    if cfg!(debug_assertions) {
        if let Some(r) = std::env::var_os("AURA_FILES_ROOT") {
            return vec![r.into()];
        }
    }
    let mut b = [0u16; 512];
    let n = unsafe { GetLogicalDriveStringsW(Some(&mut b)) } as usize;
    b[..n]
        .split(|c| *c == 0)
        .filter(|s| !s.is_empty())
        .map(|s| String::from_utf16_lossy(s))
        .filter(|s| unsafe { GetDriveTypeW(PCWSTR(wide(s).as_ptr())) } == 3)
        .map(PathBuf::from)
        .collect()
}

fn open_index(path: &Path) -> Res<Connection> {
    let db = Connection::open(path).map_err(err)?;
    db.execute_batch(
        "PRAGMA journal_mode=WAL; PRAGMA synchronous=OFF; PRAGMA mmap_size=268435456;
         CREATE TABLE IF NOT EXISTS dirs(id INTEGER PRIMARY KEY, path TEXT NOT NULL UNIQUE, mtime INTEGER NOT NULL);
         CREATE TABLE IF NOT EXISTS files(id INTEGER PRIMARY KEY, dir INTEGER NOT NULL, name TEXT NOT NULL,
           kind INTEGER NOT NULL, size INTEGER NOT NULL, mtime INTEGER NOT NULL);
         CREATE INDEX IF NOT EXISTS files_dir ON files(dir);
         CREATE INDEX IF NOT EXISTS files_kind ON files(kind, mtime);
         CREATE TABLE IF NOT EXISTS info(key TEXT PRIMARY KEY, value TEXT NOT NULL);",
    )
    .map_err(err)?;
    db.set_prepared_statement_cache_capacity(32);
    Ok(db)
}

fn millis(m: &std::fs::Metadata) -> i64 {
    m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as i64)
}

/// Forgets a folder and everything under it.
fn forget(db: &Connection, path: &str) -> rusqlite::Result<()> {
    // Every path below sorts between "path\" and "path]", the character after the backslash.
    let (from, to) = (format!("{path}\\"), format!("{path}]"));
    db.prepare_cached("DELETE FROM files WHERE dir IN (SELECT id FROM dirs WHERE path=?1 OR (path>=?2 AND path<?3))")?.execute([path, &from, &to])?;
    db.prepare_cached("DELETE FROM dirs WHERE path=?1 OR (path>=?2 AND path<?3)")?.execute([path, &from, &to])?;
    Ok(())
}

/// Makes the rows of one folder match it. Returns the folders inside that still need a visit: all of them when
/// `deep`, otherwise only ones not seen before. With `trust`, a folder whose own date has not moved is not listed
/// again, since Windows updates that date whenever something inside is added, removed or renamed.
fn sync_dir(db: &Connection, rules: &Rules, path: &Path, deep: bool, trust: bool) -> Res<Vec<PathBuf>> {
    let text = path.to_string_lossy();
    let text = text.as_ref();
    let Ok(meta) = std::fs::metadata(path) else {
        forget(db, text.trim_end_matches('\\')).map_err(err)?;
        return Ok(vec![]);
    };
    if rules.leaves_out(path) {
        return Ok(vec![]);
    }
    let mtime = millis(&meta);
    let known: Option<(i64, i64)> = db.prepare_cached("SELECT id,mtime FROM dirs WHERE path=?1").map_err(err)?.query_row([text], |r| Ok((r.get(0)?, r.get(1)?))).optional().map_err(err)?;
    if let (true, Some((id, at))) = (trust, known) {
        if at == mtime {
            let mut q = db.prepare_cached("SELECT name FROM files WHERE dir=?1 AND kind=1").map_err(err)?;
            let names = q.query_map([id], |r| r.get::<_, String>(0)).map_err(err)?.flatten().map(|n| path.join(n)).collect();
            return Ok(names);
        }
    }
    let Ok(list) = std::fs::read_dir(path) else { return Ok(vec![]) };
    let id = match known {
        Some((id, _)) => {
            db.prepare_cached("UPDATE dirs SET mtime=?2 WHERE id=?1").map_err(err)?.execute([id, mtime]).map_err(err)?;
            id
        }
        None => {
            db.prepare_cached("INSERT INTO dirs(path,mtime) VALUES(?1,?2)").map_err(err)?.execute(params![text, mtime]).map_err(err)?;
            db.last_insert_rowid()
        }
    };
    let mut old: HashMap<String, (i64, i64, i64, i64)> = HashMap::new();
    if known.is_some() {
        let mut q = db.prepare_cached("SELECT name,id,kind,size,mtime FROM files WHERE dir=?1").map_err(err)?;
        let rows = q.query_map([id], |r| Ok((r.get(0)?, (r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)))).map_err(err)?;
        old = rows.flatten().collect();
    }
    let mut next = vec![];
    for e in list.flatten() {
        // Free on Windows: the listing already carries it.
        let (Ok(t), Ok(m)) = (e.file_type(), e.metadata()) else { continue };
        // Links point elsewhere, and following them can loop. OneDrive's folders are not links.
        if t.is_symlink() || m.file_attributes() & (FILE_ATTRIBUTE_SYSTEM.0 | FILE_ATTRIBUTE_HIDDEN.0) == FILE_ATTRIBUTE_SYSTEM.0 | FILE_ATTRIBUTE_HIDDEN.0 {
            continue;
        }
        let name = e.file_name().to_string_lossy().into_owned();
        let full = e.path();
        if t.is_dir() && rules.leaves_out(&full) {
            continue;
        }
        let (kind, size, at) = if t.is_dir() { (FOLDER, 0, millis(&m)) } else { (kind_of(&name), m.len() as i64, millis(&m)) };
        match old.remove(&name) {
            Some((fid, k, s, a)) => {
                if (k, s, a) != (kind, size, at) {
                    db.prepare_cached("UPDATE files SET kind=?2,size=?3,mtime=?4 WHERE id=?1").map_err(err)?.execute([fid, kind, size, at]).map_err(err)?;
                }
                if deep && t.is_dir() {
                    next.push(full);
                }
            }
            None => {
                db.prepare_cached("INSERT INTO files(dir,name,kind,size,mtime) VALUES(?1,?2,?3,?4,?5)").map_err(err)?.execute(params![id, name, kind, size, at]).map_err(err)?;
                if t.is_dir() {
                    next.push(full);
                }
            }
        }
    }
    for (name, (fid, kind, ..)) in old {
        db.prepare_cached("DELETE FROM files WHERE id=?1").map_err(err)?.execute([fid]).map_err(err)?;
        if kind == FOLDER {
            forget(db, &path.join(name).to_string_lossy()).map_err(err)?;
        }
    }
    Ok(next)
}

// Service ---------------------------------------------------------------------------------------------------

enum Msg {
    /// Settings changed, or the app started.
    Sync,
    /// Something was added, removed, renamed (true) or written to (false).
    Changed(PathBuf, bool),
    /// Too many changes at once to be listed, so this drive is checked again.
    Lost(PathBuf),
}

#[derive(Serialize, Clone, Default, PartialEq, Debug)]
pub struct Status {
    /// `off`, `building`, `checking` or `ready`.
    state: &'static str,
    count: i64,
}

pub struct Files {
    tx: Sender<Msg>,
    status: Arc<Mutex<Status>>,
    reader: Mutex<Option<Connection>>,
    busy: Mutex<Option<InterruptHandle>>,
    asked: AtomicU64,
}

fn place(app: &AppHandle) -> Res<PathBuf> {
    app.path().app_local_data_dir().map_err(err)
}

impl Files {
    pub fn start(app: AppHandle) -> Self {
        let (tx, rx) = channel();
        let status = Arc::new(Mutex::new(Status { state: "off", count: 0 }));
        let (s, t) = (status.clone(), tx.clone());
        std::thread::Builder::new()
            .name("files".into())
            .spawn(move || {
                unsafe {
                    // Lowers disk priority as well, so building gives way to everything else.
                    let _ = SetThreadPriority(GetCurrentThread(), THREAD_MODE_BACKGROUND_BEGIN);
                }
                if let Err(e) = (Worker { app, tx: t, status: s, rules: Rules::default(), era: Arc::default() }).run(rx) {
                    eprintln!("[files] {e}");
                }
            })
            .expect("thread");
        Files { tx, status, reader: Mutex::new(None), busy: Mutex::new(None), asked: AtomicU64::new(0) }
    }

    pub fn sync(&self) {
        let _ = self.tx.send(Msg::Sync);
    }

    fn with<T>(&self, app: &AppHandle, f: impl FnOnce(&Connection) -> Res<T>) -> Res<T> {
        let mut r = self.reader.lock();
        if r.is_none() {
            let db = open_index(&place(app)?.join("files.db"))?;
            *self.busy.lock() = Some(db.get_interrupt_handle());
            *r = Some(db);
        }
        f(r.as_ref().unwrap())
    }
}

struct Worker {
    app: AppHandle,
    tx: Sender<Msg>,
    status: Arc<Mutex<Status>>,
    rules: Rules,
    /// Watchers from an earlier era stop at their next event.
    era: Arc<AtomicU64>,
}

impl Worker {
    fn say(&self, db: Option<&Connection>, state: &'static str) {
        let count = db.and_then(|d| d.query_row("SELECT coalesce(max(rowid),0) FROM files", [], |r| r.get(0)).ok()).unwrap_or(0);
        let count = match (db, state) {
            (Some(d), "ready") => d.query_row("SELECT count(*) FROM files", [], |r| r.get(0)).unwrap_or(count),
            _ => count,
        };
        let s = Status { state, count };
        *self.status.lock() = s.clone();
        let _ = self.app.emit("files:state", s);
    }

    fn run(mut self, rx: Receiver<Msg>) -> Res<()> {
        let mut db: Option<Connection> = None;
        let mut dirty: HashMap<PathBuf, Instant> = HashMap::new();
        loop {
            let msg = if dirty.is_empty() { rx.recv().map_err(|_| RecvTimeoutError::Disconnected) } else { rx.recv_timeout(Duration::from_millis(1500)) };
            match msg {
                Ok(Msg::Sync) => {
                    let store = self.app.state::<Store>();
                    let own = place(&self.app)?;
                    if !store.flag("/files/enabled") {
                        self.era.fetch_add(1, Ordering::SeqCst);
                        self.rules = Rules::default();
                        db = None;
                        dirty.clear();
                        self.say(None, "off");
                        continue;
                    }
                    let rules = Rules::read(&store, &own);
                    if db.is_some() && rules == self.rules {
                        continue;
                    }
                    self.rules = rules;
                    let c = match db.take() {
                        Some(c) => c,
                        None => open_index(&own.join("files.db"))?,
                    };
                    // Different rules can both add and remove, so the folders' dates prove nothing.
                    let mark = format!("{:?}", self.rules);
                    let same = c.query_row("SELECT value FROM info WHERE key='rules'", [], |r| r.get::<_, String>(0)).optional().map_err(err)?.as_deref() == Some(&mark);
                    if !same {
                        self.sweep(&c)?;
                    }
                    // Watching first means nothing can change unseen during the walk.
                    self.watch();
                    self.walk(&c, self.rules.roots.clone(), same)?;
                    c.execute("INSERT OR REPLACE INTO info VALUES('rules',?1)", [mark]).map_err(err)?;
                    self.say(Some(&c), "ready");
                    db = Some(c);
                }
                Ok(Msg::Changed(p, names)) => {
                    let Some(c) = &db else { continue };
                    // Writing inside a folder also touches the folder itself, which says nothing new.
                    if !names && c.prepare_cached("SELECT 1 FROM dirs WHERE path=?1").and_then(|mut q| q.exists([p.to_string_lossy()])).unwrap_or(false) {
                        continue;
                    }
                    if let Some(d) = p.parent() {
                        // Files being written all the time, such as logs, are looked at every ten seconds at most.
                        let when = Instant::now() + Duration::from_millis(if names { 400 } else { 10_000 });
                        let at = dirty.entry(d.into()).or_insert(when);
                        *at = (*at).min(when);
                    }
                }
                Ok(Msg::Lost(root)) => {
                    if let Some(c) = &db {
                        self.walk(c, vec![root], true)?;
                        self.say(Some(c), "ready");
                    }
                }
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => return Ok(()),
            }
            let Some(c) = &db else { continue };
            let now = Instant::now();
            let ready: Vec<PathBuf> = dirty.iter().filter(|d| *d.1 <= now).map(|d| d.0.clone()).collect();
            if ready.is_empty() {
                continue;
            }
            let t = c.unchecked_transaction().map_err(err)?;
            let mut stack = vec![];
            for d in ready {
                dirty.remove(&d);
                stack.extend(sync_dir(&t, &self.rules, &d, false, false)?);
            }
            while let Some(d) = stack.pop() {
                stack.extend(sync_dir(&t, &self.rules, &d, true, false)?);
            }
            t.commit().map_err(err)?;
            let _ = self.app.emit("files:changed", ());
        }
    }

    /// Drops everything the rules now leave out, and drives that are gone.
    fn sweep(&self, db: &Connection) -> Res<()> {
        let all: Vec<String> = db.prepare("SELECT path FROM dirs").map_err(err)?.query_map([], |r| r.get(0)).map_err(err)?.flatten().collect();
        let t = db.unchecked_transaction().map_err(err)?;
        for p in all {
            let path = Path::new(&p);
            if self.rules.leaves_out(path) || !self.rules.roots.iter().any(|r| path.starts_with(r)) {
                forget(&t, p.trim_end_matches('\\')).map_err(err)?;
            }
        }
        t.commit().map_err(err)
    }

    fn walk(&self, db: &Connection, mut stack: Vec<PathBuf>, trust: bool) -> Res<()> {
        let state = if trust { "checking" } else { "building" };
        self.say(Some(db), state);
        let mut t = db.unchecked_transaction().map_err(err)?;
        let mut told = Instant::now();
        while let Some(d) = stack.pop() {
            stack.extend(sync_dir(&t, &self.rules, &d, true, trust)?);
            if told.elapsed() > Duration::from_millis(700) {
                t.commit().map_err(err)?;
                self.say(Some(db), state);
                t = db.unchecked_transaction().map_err(err)?;
                told = Instant::now();
                if !self.app.state::<Store>().flag("/files/enabled") {
                    break;
                }
            }
        }
        t.commit().map_err(err)
    }

    fn watch(&self) {
        let era = self.era.fetch_add(1, Ordering::SeqCst) + 1;
        for root in self.rules.roots.clone() {
            let (tx, now, rules) = (self.tx.clone(), self.era.clone(), self.rules.clone());
            std::thread::spawn(move || unsafe { watch(root, tx, rules, || now.load(Ordering::SeqCst) == era) });
        }
    }
}

/// Reports changes under `root` until `live` says stop. The thread sleeps in between.
unsafe fn watch(root: PathBuf, tx: Sender<Msg>, rules: Rules, live: impl Fn() -> bool) {
    let p = wide(&root.to_string_lossy());
    let Ok(h) = CreateFileW(PCWSTR(p.as_ptr()), FILE_LIST_DIRECTORY.0, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, None, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, None) else { return };
    struct Close(HANDLE);
    impl Drop for Close {
        fn drop(&mut self) {
            unsafe {
                let _ = CloseHandle(self.0);
            }
        }
    }
    let _close = Close(h);
    let mut buf = vec![0u64; 8192]; // 64 KB, aligned as the records need.
    loop {
        let mut n = 0u32;
        let what = FILE_NOTIFY_CHANGE_FILE_NAME | FILE_NOTIFY_CHANGE_DIR_NAME | FILE_NOTIFY_CHANGE_LAST_WRITE;
        if ReadDirectoryChangesW(h, buf.as_mut_ptr() as *mut _, 65536, true, what, Some(&mut n), None, None).is_err() || !live() {
            return;
        }
        if n == 0 {
            let _ = tx.send(Msg::Lost(root.clone()));
            continue;
        }
        let mut seen = HashSet::new();
        let mut at = buf.as_ptr() as *const u8;
        loop {
            let r = &*(at as *const FILE_NOTIFY_INFORMATION);
            let name = std::slice::from_raw_parts(r.FileName.as_ptr(), r.FileNameLength as usize / 2);
            let path = root.join(String::from_utf16_lossy(name));
            let names = r.Action != FILE_ACTION_MODIFIED;
            if !rules.leaves_out(&path) && seen.insert((path.clone(), names)) {
                let _ = tx.send(Msg::Changed(path, names));
            }
            if r.NextEntryOffset == 0 {
                break;
            }
            at = at.add(r.NextEntryOffset as usize);
        }
    }
}

// Searching -------------------------------------------------------------------------------------------------

#[derive(Serialize, Debug, PartialEq)]
pub struct Hit {
    id: i64,
    name: String,
    folder: String,
    kind: &'static str,
    size: i64,
    at: i64,
}

fn like(s: &str) -> String {
    format!("%{}%", s.replace('!', "!!").replace('%', "!%").replace('_', "!_"))
}

/// Every word must appear in the name. `part\word` also asks for `part` in the folder.
fn find(db: &Connection, text: &str, kind: &str, sort: &str) -> rusqlite::Result<Vec<Hit>> {
    let (folder, rest) = text.rsplit_once('\\').map_or(("", text), |(a, b)| (a, b));
    let words: Vec<&str> = rest.split_whitespace().collect();
    let only = match kind {
        "folders" => Some(FOLDER),
        k => KINDS.iter().find(|x| x.0 == k).map(|x| x.1),
    };
    let mut args: Vec<String> = vec![];
    let mut arg = |s: String| {
        args.push(s);
        format!("?{}", args.len())
    };
    let mut cond: Vec<String> = words.iter().map(|w| format!("f.name LIKE {} ESCAPE '!'", arg(like(w)))).collect();
    if let Some(k) = only {
        cond.push(format!("f.kind={k}"));
    } else if kind == "files" {
        cond.push("f.kind<>1".into());
    } else if words.is_empty() && folder.is_empty() {
        cond.push("f.kind>1".into()); // Recent things people made, not whatever a program wrote last.
    }
    if !folder.is_empty() {
        cond.push(format!("f.dir IN (SELECT id FROM dirs WHERE path LIKE {} ESCAPE '!')", arg(like(folder))));
    }
    let order = match (sort, words.is_empty()) {
        ("newest", _) | ("best", true) => "f.mtime DESC".into(),
        ("largest", _) => "f.size DESC".into(),
        ("name", _) => "f.name COLLATE NOCASE".into(),
        _ => {
            let w = words[0];
            let begins = arg(like(w).trim_start_matches('%').into());
            let word = ["% ", "%-", "%!_", "%."].map(|p| format!("f.name LIKE {} ESCAPE '!'", arg(format!("{p}{}", like(w).trim_start_matches('%'))))).join(" OR ");
            format!("CASE WHEN f.name LIKE {begins} ESCAPE '!' THEN 0 WHEN {word} THEN 1 ELSE 2 END, f.kind=0, length(f.name), f.mtime DESC")
        }
    };
    let sql = format!(
        "SELECT x.id,x.name,d.path,x.kind,x.size,x.mtime FROM
           (SELECT f.id,f.name,f.dir,f.kind,f.size,f.mtime,row_number() OVER () n FROM (SELECT * FROM files f WHERE {} ORDER BY {order} LIMIT 200) f) x
         JOIN dirs d ON d.id=x.dir ORDER BY x.n",
        if cond.is_empty() { "1".into() } else { cond.join(" AND ") }
    );
    let mut q = db.prepare(&sql)?;
    let rows = q.query_map(params_from_iter(args), |r| {
        let k: i64 = r.get(3)?;
        Ok(Hit {
            id: r.get(0)?,
            name: r.get(1)?,
            folder: r.get(2)?,
            kind: if k == FOLDER { "folders" } else { KINDS.iter().find(|x| x.1 == k).map_or("files", |x| x.0) },
            size: r.get(4)?,
            at: r.get(5)?,
        })
    })?;
    rows.collect()
}

#[derive(Serialize)]
pub struct Answer {
    hits: Vec<Hit>,
    ms: f64,
    /// True when a newer search overtook this one.
    stale: bool,
}

#[tauri::command(async)]
pub fn files_find(app: AppHandle, files: State<Files>, text: String, kind: String, sort: String) -> Res<Answer> {
    let turn = files.asked.fetch_add(1, Ordering::SeqCst) + 1;
    // Typing on makes the previous answer useless.
    if let Some(b) = files.busy.lock().as_ref() {
        b.interrupt();
    }
    let began = Instant::now();
    let r = files.with(&app, |db| {
        if files.asked.load(Ordering::SeqCst) != turn {
            return Ok(vec![]);
        }
        find(db, text.trim(), &kind, &sort).or_else(|e| if e.sqlite_error_code() == Some(rusqlite::ErrorCode::OperationInterrupted) { Ok(vec![]) } else { Err(err(e)) })
    })?;
    let ms = began.elapsed().as_secs_f64() * 1000.0;
    // The disk has the last word on what exists and how big it is.
    let hits = r
        .into_iter()
        .filter_map(|mut h| {
            let m = std::fs::metadata(Path::new(&h.folder).join(&h.name)).ok()?;
            h.at = millis(&m);
            h.size = if m.is_dir() { 0 } else { m.len() as i64 };
            Some(h)
        })
        .collect();
    Ok(Answer { hits, ms, stale: files.asked.load(Ordering::SeqCst) != turn })
}

#[tauri::command]
pub fn files_state(files: State<Files>) -> Status {
    files.status.lock().clone()
}

/// Forgets the index. It is only a list of names and is built again if search is used.
#[tauri::command(async)]
pub fn files_forget(app: AppHandle, store: State<Store>, files: State<Files>) -> Res<()> {
    let before = store.settings();
    let after = store.patch(&serde_json::json!({"files": {"enabled": false}}))?;
    crate::settings_changed(&app, &before, &after)?;
    for _ in 0..100 {
        if files.status.lock().state == "off" {
            break;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    *files.busy.lock() = None;
    *files.reader.lock() = None;
    std::thread::sleep(Duration::from_millis(100));
    for f in ["files.db", "files.db-wal", "files.db-shm"] {
        let p = place(&app)?.join(f);
        if p.exists() {
            std::fs::remove_file(p).map_err(err)?;
        }
    }
    Ok(())
}

fn path_of(app: &AppHandle, files: &Files, id: i64) -> Res<PathBuf> {
    let p = files.with(app, |db| {
        db.query_row("SELECT d.path,f.name FROM files f JOIN dirs d ON d.id=f.dir WHERE f.id=?1", [id], |r| Ok(Path::new(&r.get::<_, String>(0)?).join(r.get::<_, String>(1)?)))
            .optional()
            .map_err(err)
    })?;
    p.filter(|p| p.exists()).ok_or("That file has been moved or deleted.".into())
}

/// Pages name a file by its place in the index, so they can only reach files that were found.
#[tauri::command(async)]
pub fn files_do(app: AppHandle, files: State<Files>, id: i64, action: String) -> Res<()> {
    let p = path_of(&app, &files, id)?;
    match action.as_str() {
        "open" => dock::open_uri(&p.to_string_lossy()),
        "reveal" => reveal(&p),
        "copy" => clipboard::set_text(&p.to_string_lossy()),
        _ => Err("unknown action".into()),
    }
}

pub fn reveal(p: &Path) -> Res<()> {
    let _com = Com::new();
    let w = wide(&p.to_string_lossy());
    unsafe {
        let id = ILCreateFromPathW(PCWSTR(w.as_ptr()));
        if id.is_null() {
            return Err("That file has been moved or deleted.".into());
        }
        let r = SHOpenFolderAndSelectItems(id, None, 0).map_err(err);
        ILFree(Some(id));
        r
    }
}

#[derive(Serialize)]
pub struct Preview {
    image: Option<String>,
    text: Option<String>,
}

/// A picture of the file as File Explorer would show it, or the start of a text.
#[tauri::command(async)]
pub fn files_preview(app: AppHandle, files: State<Files>, id: i64, size: i32) -> Res<Preview> {
    let p = path_of(&app, &files, id)?;
    let m = std::fs::metadata(&p).map_err(err)?;
    let mut text = None;
    if m.is_file() && size > 300 {
        const PLAIN: [&str; 24] = ["txt", "md", "csv", "json", "log", "ini", "toml", "yaml", "yml", "xml", "html", "css", "js", "ts", "tsx", "py", "rs", "c", "cpp", "h", "java", "ps1", "sh", "bat"];
        let ext = p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
        // A file kept only in the cloud would be downloaded by reading it.
        let here = m.file_attributes() & (FILE_ATTRIBUTE_OFFLINE.0 | FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS.0) == 0;
        if here && PLAIN.contains(&ext.as_str()) {
            use std::io::Read;
            let mut b = vec![];
            std::fs::File::open(&p).and_then(|f| f.take(6000).read_to_end(&mut b)).map_err(err)?;
            text = Some(String::from_utf8_lossy(&b).trim_end_matches('\u{fffd}').to_string());
        }
    }
    let image = if text.is_some() { None } else { thumb(&app, &p, &m, size.clamp(32, 1024)).ok() };
    Ok(Preview { image, text })
}

fn thumb(app: &AppHandle, p: &Path, m: &std::fs::Metadata, size: i32) -> Res<String> {
    let dir = place(app)?.join("previews");
    std::fs::create_dir_all(&dir).map_err(err)?;
    let out = dir.join(format!("{}.png", hash(&format!("{}{}{size}", p.display(), millis(m)))));
    if !out.exists() {
        let _com = Com::new();
        unsafe { dock::extract_icon(&p.to_string_lossy(), size, SIIGBF_THUMBNAILONLY | SIIGBF_BIGGERSIZEOK) }?.save(&out).map_err(err)?;
    }
    Ok(out.to_string_lossy().into())
}

/// The icon for a kind of file. Programs and shortcuts have their own.
#[tauri::command(async)]
pub fn files_icon(app: AppHandle, files: State<Files>, id: i64) -> Res<String> {
    let p = path_of(&app, &files, id)?;
    let ext = p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    let key = match ext.as_str() {
        _ if p.is_dir() => "folder".into(),
        "exe" | "lnk" | "ico" | "url" | "appref-ms" => hash(&p.to_string_lossy()),
        e => hash(e),
    };
    let dir = place(&app)?.join("icons");
    std::fs::create_dir_all(&dir).map_err(err)?;
    let out = dir.join(format!("kind-{key}.png"));
    if !out.exists() {
        let _com = Com::new();
        unsafe { dock::extract_icon(&p.to_string_lossy(), 64, SIIGBF_ICONONLY | SIIGBF_BIGGERSIZEOK) }?.save(&out).map_err(err)?;
    }
    Ok(out.to_string_lossy().into())
}

/// Keeps the newest previews only.
pub fn tidy(app: &AppHandle) -> Res<()> {
    let Ok(list) = std::fs::read_dir(place(app)?.join("previews")) else { return Ok(()) };
    let mut all: Vec<_> = list.flatten().filter_map(|e| Some((e.metadata().ok()?.created().ok()?, e.path()))).collect();
    all.sort_by(|a, b| b.0.cmp(&a.0));
    for (_, p) in all.into_iter().skip(1500) {
        let _ = std::fs::remove_file(p);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn walk(db: &Connection, r: &Rules, trust: bool) {
        let mut s = r.roots.clone();
        while let Some(d) = s.pop() {
            s.extend(sync_dir(db, r, &d, true, trust).unwrap());
        }
    }
    fn names(db: &Connection, q: &str, kind: &str) -> Vec<String> {
        find(db, q, kind, "best").unwrap().into_iter().map(|h| h.name).collect()
    }
    fn temp(tag: &str) -> PathBuf {
        // Not the temporary folder: that is inside AppData, which is left out.
        let d = std::env::current_dir().unwrap().join("target").join(format!("files-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn index_follows_the_disk() {
        let root = temp("a");
        for f in [r"Trips\Lisbon\tram 28.jpg", r"Trips\Lisbon\notes.txt", r"Trips\report 100%.pdf", r"code\node_modules\x\index.js", r"AppData\secret.txt", "my_tram.mp4"] {
            let p = root.join(f);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(p, "x").unwrap();
        }
        let db = open_index(Path::new(":memory:")).unwrap();
        let mut r = Rules { roots: vec![root.clone()], ..Default::default() };
        walk(&db, &r, false);
        assert_eq!(names(&db, "tram", "all"), ["tram 28.jpg", "my_tram.mp4"]);
        assert_eq!(names(&db, "tram", "videos"), ["my_tram.mp4"]);
        assert_eq!(names(&db, "28 tram", "all"), ["tram 28.jpg"]);
        assert_eq!(names(&db, "0%", "all"), ["report 100%.pdf"]);
        assert_eq!(names(&db, r"lisbon\notes", "all"), ["notes.txt"]);
        assert_eq!(names(&db, "lis", "folders"), ["Lisbon"]);
        assert!(names(&db, "secret", "all").is_empty() && names(&db, "index", "all").is_empty());

        // While AURA is off: a folder is renamed, a file goes, another arrives.
        std::thread::sleep(Duration::from_millis(20));
        std::fs::rename(root.join(r"Trips\Lisbon"), root.join(r"Trips\Porto")).unwrap();
        std::fs::remove_file(root.join("my_tram.mp4")).unwrap();
        std::fs::write(root.join(r"Trips\Porto\bridge.png"), "x").unwrap();
        walk(&db, &r, true);
        assert_eq!(names(&db, "tram", "all"), ["tram 28.jpg"]);
        assert_eq!(find(&db, "tram", "all", "best").unwrap()[0].folder, root.join(r"Trips\Porto").to_string_lossy());
        assert_eq!(names(&db, "bridge", "all"), ["bridge.png"]);
        let n: i64 = db.query_row("SELECT count(*) FROM dirs WHERE path LIKE '%Lisbon%'", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 0);

        r.system = true;
        walk(&db, &r, false);
        assert_eq!(names(&db, "secret", "all"), ["secret.txt"]);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn changes_are_reported() {
        let root = temp("w");
        let (tx, rx) = channel();
        let (r, rules) = (root.clone(), Rules::default());
        std::thread::spawn(move || unsafe { watch(r, tx, rules, || true) });
        std::thread::sleep(Duration::from_millis(150));
        std::fs::create_dir(root.join("AppData")).unwrap();
        std::fs::write(root.join("new.txt"), "x").unwrap();
        let got = std::iter::from_fn(|| rx.recv_timeout(Duration::from_secs(2)).ok()).find(|m| matches!(m, Msg::Changed(p, true) if p.ends_with("new.txt")));
        assert!(got.is_some());
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn only_drives_get_the_short_list() {
        let r = Rules { skip: vec![r"d:\private".into()], ..Default::default() };
        for p in [r"C:\Windows", r"C:\Windows\System32", r"C:\Users\x\AppData\Local", r"D:\Private\a", r"C:\$Recycle.Bin"] {
            assert!(r.leaves_out(Path::new(p)), "{p}");
        }
        for p in [r"C:\Users\x\Windows", r"D:\Privates", r"C:\Users\x\Documents"] {
            assert!(!r.leaves_out(Path::new(p)), "{p}");
        }
    }

    /// Real drives, names never printed. Run by hand: cargo test -r measure -- --ignored --nocapture
    #[test]
    #[ignore]
    fn measure() {
        let p = std::env::temp_dir().join("aura-measure.db");
        let _ = std::fs::remove_file(&p);
        let db = open_index(&p).unwrap();
        let r = Rules { roots: roots(), ..Default::default() };
        unsafe { let _ = SetThreadPriority(GetCurrentThread(), THREAD_MODE_BACKGROUND_BEGIN); }
        for trust in [false, true] {
            let t = Instant::now();
            let tx = db.unchecked_transaction().unwrap();
            walk(&tx, &r, trust);
            tx.commit().unwrap();
            println!("walk trust={trust}: {:.1}s", t.elapsed().as_secs_f64());
        }
        let n: i64 = db.query_row("SELECT count(*) FROM files", [], |r| r.get(0)).unwrap();
        println!("{n} names, {} MB", std::fs::metadata(&p).unwrap().len() >> 20);
        for q in ["a", "re", "report", "img 20", "zzzzqq", r"downloads\a", ""] {
            let t = Instant::now();
            let k = find(&db, q, "all", "best").unwrap().len();
            println!("{q:?}: {k} in {:.0} ms", t.elapsed().as_secs_f64() * 1000.0);
        }
        drop(db);
        for e in ["", "-wal", "-shm"] { let _ = std::fs::remove_file(format!("{}{e}", p.display())); }
    }
}
