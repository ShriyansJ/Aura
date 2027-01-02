//! Persistent state. Settings are stored as the difference from `shared/defaults.json`.

use parking_lot::{Mutex, RwLock};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use serde_json::{json, Map, Value};
use std::{path::Path, sync::Arc};
use tauri::{AppHandle, Emitter, Manager, State};

pub type Res<T> = Result<T, String>;
pub fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

const DEFAULTS: &str = include_str!("../../shared/defaults.json");

pub struct Store {
    pub(crate) db: Mutex<Connection>,
    overrides: Mutex<Value>,
    effective: RwLock<Arc<Value>>,
}

/// Deep merge. Objects merge key by key, everything else (including null and arrays) replaces.
pub fn merge(base: &mut Value, patch: &Value) {
    match (base, patch) {
        (Value::Object(b), Value::Object(p)) => {
            for (k, v) in p {
                match b.get_mut(k) {
                    Some(slot) if slot.is_object() && v.is_object() => merge(slot, v),
                    _ => {
                        b.insert(k.clone(), v.clone());
                    }
                }
            }
        }
        (b, p) => *b = p.clone(),
    }
}

pub fn defaults() -> Value {
    serde_json::from_str(DEFAULTS).expect("shared/defaults.json is valid")
}

/// Replaces a monitor key wherever it appears as a name or a value.
fn rename(v: &mut Value, old: &str, new: &str) {
    match v {
        Value::String(s) if s == old => *s = new.into(),
        Value::Array(a) => a.iter_mut().for_each(|x| rename(x, old, new)),
        Value::Object(m) => {
            if let Some(x) = m.remove(old) {
                m.insert(new.into(), x);
            }
            m.values_mut().for_each(|x| rename(x, old, new));
        }
        _ => {}
    }
}

fn effective(overrides: &Value) -> Arc<Value> {
    let mut v = defaults();
    merge(&mut v, overrides);
    Arc::new(v)
}

/// A wrong type would reach every surface, so drop anything that does not match the default's shape.
/// Null defaults mean "use the theme", and accept any type.
fn sanitize(patch: &Value, shape: &Value) -> Value {
    let (Some(p), Some(s)) = (patch.as_object(), shape.as_object()) else {
        return json!({});
    };
    let mut out = Map::new();
    for (k, v) in p {
        let Some(d) = s.get(k) else { continue };
        if k == "monitors" {
            if v.is_object() {
                out.insert(k.clone(), v.clone());
            }
            continue;
        }
        let ok = match d {
            Value::Null => true,
            Value::Bool(_) => v.is_boolean(),
            Value::Number(_) => v.is_number(),
            Value::String(_) => v.is_string(),
            Value::Array(_) => v.is_array(),
            Value::Object(_) => {
                if v.is_object() {
                    out.insert(k.clone(), sanitize(v, d));
                }
                continue;
            }
        };
        if ok {
            out.insert(k.clone(), v.clone());
        }
    }
    Value::Object(out)
}

impl Store {
    pub fn open(path: &Path) -> Res<Self> {
        let db = Connection::open(path).map_err(err)?;
        db.execute_batch(
            "PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;
             CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY CHECK(id=1), json TEXT NOT NULL);
             CREATE TABLE IF NOT EXISTS records(
               id TEXT PRIMARY KEY, kind TEXT NOT NULL, json TEXT NOT NULL,
               created INTEGER NOT NULL DEFAULT (unixepoch()), updated INTEGER NOT NULL DEFAULT (unixepoch()));
             CREATE INDEX IF NOT EXISTS records_kind ON records(kind);
             CREATE TABLE IF NOT EXISTS log(
               id INTEGER PRIMARY KEY, kind TEXT NOT NULL, ref TEXT NOT NULL DEFAULT '',
               day TEXT NOT NULL, value REAL NOT NULL DEFAULT 1, at INTEGER NOT NULL DEFAULT (unixepoch()));
             CREATE INDEX IF NOT EXISTS log_kind_day ON log(kind, day);
             CREATE TABLE IF NOT EXISTS monitors(key TEXT PRIMARY KEY, name TEXT NOT NULL, last_seen INTEGER NOT NULL);
             CREATE TABLE IF NOT EXISTS wallpapers(
               id TEXT PRIMARY KEY, path TEXT, title TEXT, favourite INTEGER NOT NULL DEFAULT 0,
               added INTEGER NOT NULL DEFAULT (unixepoch()));
             CREATE TABLE IF NOT EXISTS system_backup(
               key TEXT PRIMARY KEY, value TEXT NOT NULL, captured INTEGER NOT NULL DEFAULT (unixepoch()));
             CREATE TABLE IF NOT EXISTS notify_apps(
               app TEXT PRIMARY KEY, name TEXT NOT NULL, icon TEXT, allow INTEGER NOT NULL DEFAULT 1,
               preview INTEGER NOT NULL DEFAULT 1, sound INTEGER NOT NULL DEFAULT 1, priority INTEGER NOT NULL DEFAULT 0);
             CREATE TABLE IF NOT EXISTS notes(
               id INTEGER PRIMARY KEY AUTOINCREMENT, win INTEGER NOT NULL, app TEXT NOT NULL, title TEXT NOT NULL,
               body TEXT NOT NULL, message INTEGER NOT NULL, at INTEGER NOT NULL, read INTEGER NOT NULL DEFAULT 0,
               UNIQUE(win, app, at));
             CREATE INDEX IF NOT EXISTS notes_at ON notes(at);
             CREATE TABLE IF NOT EXISTS lyrics(
               key TEXT PRIMARY KEY, synced TEXT, plain TEXT, instrumental INTEGER NOT NULL DEFAULT 0,
               at INTEGER NOT NULL DEFAULT (unixepoch()));
             CREATE TABLE IF NOT EXISTS secrets(key TEXT PRIMARY KEY, value BLOB NOT NULL);
             CREATE TABLE IF NOT EXISTS clips(
               id INTEGER PRIMARY KEY AUTOINCREMENT, hash TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, body BLOB, file TEXT,
               w INTEGER NOT NULL, h INTEGER NOT NULL, app TEXT NOT NULL, at INTEGER NOT NULL, pinned INTEGER NOT NULL DEFAULT 0);
             CREATE TABLE IF NOT EXISTS canvases(
               id TEXT PRIMARY KEY, name TEXT NOT NULL, paper TEXT NOT NULL, thumb TEXT, doc TEXT NOT NULL,
               updated INTEGER NOT NULL DEFAULT (unixepoch()));
             PRAGMA user_version=3;",
        )
        .map_err(err)?;
        let raw: Option<String> = db
            .query_row("SELECT json FROM settings WHERE id=1", [], |r| r.get(0))
            .optional()
            .map_err(err)?;
        let overrides = raw
            .and_then(|s| serde_json::from_str(&s).ok())
            .map(|v| sanitize(&v, &defaults()))
            .unwrap_or_else(|| json!({}));
        Ok(Self {
            effective: RwLock::new(effective(&overrides)),
            overrides: Mutex::new(overrides),
            db: Mutex::new(db),
        })
    }

    pub fn settings(&self) -> Arc<Value> {
        self.effective.read().clone()
    }

    /// Reads a setting by JSON pointer, for example `/dock/enabled`.
    pub fn get(&self, pointer: &str) -> Value {
        self.settings().pointer(pointer).cloned().unwrap_or(Value::Null)
    }

    /// Something only this Windows account can read back, such as a sign-in.
    pub fn secret(&self, key: &str) -> Option<Value> {
        let raw: Vec<u8> = self.db.lock().query_row("SELECT value FROM secrets WHERE key=?1", [key], |r| r.get(0)).ok()?;
        serde_json::from_slice(&protect(&raw, false).ok()?).ok()
    }
    pub fn secret_keep(&self, key: &str, v: Option<&Value>) -> Res<()> {
        let sealed = v.map(|v| protect(v.to_string().as_bytes(), true)).transpose()?;
        let db = self.db.lock();
        match sealed {
            None => db.execute("DELETE FROM secrets WHERE key=?1", [key]),
            Some(s) => db.execute("INSERT OR REPLACE INTO secrets(key,value) VALUES(?1,?2)", rusqlite::params![key, s]),
        }
        .map(drop)
        .map_err(err)
    }

    pub fn flag(&self, pointer: &str) -> bool {
        self.get(pointer).as_bool().unwrap_or(false)
    }

    /// A module's settings with the given monitor's overrides applied.
    pub fn module_for(&self, module: &str, monitor: &str) -> Value {
        let s = self.settings();
        let mut v = s.get(module).cloned().unwrap_or(json!({}));
        if let Some(o) = s["monitors"].get(monitor).and_then(|m| m.get(module)).filter(|o| o.is_object()) {
            merge(&mut v, o);
        }
        v
    }

    fn commit(&self, next: Value) -> Res<Arc<Value>> {
        let text = serde_json::to_string(&next).map_err(err)?;
        self.db
            .lock()
            .execute(
                "INSERT INTO settings(id,json) VALUES(1,?1) ON CONFLICT(id) DO UPDATE SET json=?1",
                [text],
            )
            .map_err(err)?;
        let eff = effective(&next);
        *self.effective.write() = eff.clone();
        Ok(eff)
    }

    pub fn patch(&self, patch: &Value) -> Res<Arc<Value>> {
        let mut o = self.overrides.lock();
        let mut next = o.clone();
        merge(&mut next, &sanitize(patch, &defaults()));
        let eff = self.commit(next.clone())?;
        *o = next;
        Ok(eff)
    }

    /// Reads the settings again after something else replaced them.
    pub fn reload(&self) -> Res<()> {
        let mut o = self.overrides.lock();
        let raw: Option<String> = self.db.lock().query_row("SELECT json FROM settings WHERE id=1", [], |r| r.get(0)).optional().map_err(err)?;
        let next = raw.and_then(|s| serde_json::from_str(&s).ok()).map(|v: Value| sanitize(&v, &defaults())).unwrap_or_else(|| json!({}));
        *self.effective.write() = effective(&next);
        *o = next;
        Ok(())
    }

    pub fn reset(&self, module: Option<&str>) -> Res<Arc<Value>> {
        let mut o = self.overrides.lock();
        let mut next = o.clone();
        match (module, next.as_object_mut()) {
            (Some(m), Some(obj)) => {
                obj.remove(m);
                if let Some(mons) = obj.get_mut("monitors").and_then(Value::as_object_mut) {
                    for v in mons.values_mut() {
                        if let Some(x) = v.as_object_mut() {
                            x.remove(m);
                        }
                    }
                }
            }
            _ => next = json!({"general": {"onboarded": true}}),
        }
        let eff = self.commit(next.clone())?;
        *o = next;
        Ok(eff)
    }

    pub fn records(&self, kind: &str) -> Res<Vec<Value>> {
        let db = self.db.lock();
        let mut q = db
            .prepare_cached("SELECT id, json FROM records WHERE kind=?1 ORDER BY created, rowid")
            .map_err(err)?;
        let rows = q
            .query_map([kind], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
            .map_err(err)?;
        let mut out = vec![];
        for row in rows {
            let (id, text) = row.map_err(err)?;
            if let Ok(mut v) = serde_json::from_str::<Value>(&text) {
                if v.is_object() {
                    v["id"] = json!(id);
                    out.push(v);
                }
            }
        }
        Ok(out)
    }

    pub fn put_record(&self, kind: &str, id: &str, data: &Value) -> Res<()> {
        if !data.is_object() {
            return Err("record must be an object".into());
        }
        self.db
            .lock()
            .execute(
                "INSERT INTO records(id,kind,json) VALUES(?1,?2,?3)
                 ON CONFLICT(id) DO UPDATE SET json=?3, updated=unixepoch()",
                params![id, kind, data.to_string()],
            )
            .map_err(err)?;
        Ok(())
    }

    pub fn delete_record(&self, kind: &str, id: &str) -> Res<()> {
        self.db.lock().execute("DELETE FROM records WHERE id=?1 AND kind=?2", [id, kind]).map(|_| ()).map_err(err)
    }

    /// Lyrics seen before. "None found" is believed for two weeks, since people keep adding them.
    pub fn lyrics_cached(&self, key: &str) -> Option<(Option<String>, Option<String>, bool)> {
        self.db
            .lock()
            .query_row(
                "SELECT synced,plain,instrumental FROM lyrics WHERE key=?1
                 AND (synced IS NOT NULL OR instrumental OR at > unixepoch() - 14*86400)",
                [key],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()
            .ok()
            .flatten()
    }

    pub fn lyrics_keep(&self, key: &str, synced: Option<&str>, plain: Option<&str>, instrumental: bool) -> Res<()> {
        let db = self.db.lock();
        db.execute("INSERT OR REPLACE INTO lyrics(key,synced,plain,instrumental) VALUES(?1,?2,?3,?4)", params![key, synced, plain, instrumental])
            .map_err(err)?;
        db.execute("DELETE FROM lyrics WHERE key NOT IN (SELECT key FROM lyrics ORDER BY at DESC LIMIT 800)", [])
            .map(drop)
            .map_err(err)
    }

    pub fn log_add(&self, kind: &str, reference: &str, day: &str, value: f64) -> Res<i64> {
        let db = self.db.lock();
        db.execute(
            "INSERT INTO log(kind,ref,day,value) VALUES(?1,?2,?3,?4)",
            params![kind, reference, day, value],
        )
        .map_err(err)?;
        Ok(db.last_insert_rowid())
    }

    /// Records a Windows value the first time only, so the original is never overwritten by our own.
    pub fn backup_once(&self, key: &str, value: &str) -> Res<()> {
        self.db
            .lock()
            .execute("INSERT OR IGNORE INTO system_backup(key,value) VALUES(?1,?2)", [key, value])
            .map_err(err)?;
        Ok(())
    }

    pub fn backup(&self, key: &str) -> Option<String> {
        self.db
            .lock()
            .query_row("SELECT value FROM system_backup WHERE key=?1", [key], |r| r.get(0))
            .optional()
            .ok()
            .flatten()
    }

    pub fn backup_clear(&self, key: &str) {
        let _ = self.db.lock().execute("DELETE FROM system_backup WHERE key=?1", [key]);
    }

    /// A display with a faulty or generic driver has no device path, so it is known by its adapter name
    /// (`\\\\.\\DISPLAY1`) until that is fixed. When the only display switches between the two forms it is the same
    /// screen, and everything saved for it moves to the new key. Real paths are never merged with each other.
    pub fn adopt_monitor(&self, keys: &[&str]) -> Res<()> {
        let [key] = keys else { return Ok(()) };
        let adapter = |k: &str| k.starts_with(r"\\.\");
        let last: Option<String> = self
            .db
            .lock()
            .query_row("SELECT key FROM monitors ORDER BY last_seen DESC, rowid DESC LIMIT 1", [], |r| r.get(0))
            .optional()
            .map_err(err)?;
        let Some(old) = last.filter(|o| o != key && (adapter(o) || adapter(key))) else { return Ok(()) };
        let mut db = self.db.lock();
        let tx = db.transaction().map_err(err)?;
        tx.execute("UPDATE records SET json=json_set(json,'$.monitor',?2) WHERE json_extract(json,'$.monitor')=?1", [&old, *key])
            .map_err(err)?;
        tx.execute("UPDATE OR IGNORE system_backup SET key='wallpaper:'||?2 WHERE key='wallpaper:'||?1", [&old, *key])
            .map_err(err)?;
        tx.execute("UPDATE OR REPLACE monitors SET key=?2, last_seen=unixepoch() WHERE key=?1", [&old, *key]).map_err(err)?;
        let mut o = self.overrides.lock();
        rename(&mut o, &old, key);
        tx.execute("INSERT INTO settings(id,json) VALUES(1,?1) ON CONFLICT(id) DO UPDATE SET json=?1", [o.to_string()])
            .map_err(err)?;
        tx.commit().map_err(err)?;
        *self.effective.write() = effective(&o);
        Ok(())
    }

    pub fn seen_monitor(&self, key: &str, name: &str) {
        let _ = self.db.lock().execute(
            "INSERT INTO monitors(key,name,last_seen) VALUES(?1,?2,unixepoch())
             ON CONFLICT(key) DO UPDATE SET name=?2, last_seen=unixepoch()",
            [key, name],
        );
    }

    pub fn wallpaper_rows(&self) -> Res<Vec<(String, Option<String>, Option<String>, bool)>> {
        let db = self.db.lock();
        let mut q = db
            .prepare_cached("SELECT id,path,title,favourite FROM wallpapers ORDER BY added DESC")
            .map_err(err)?;
        let rows = q
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
            .map_err(err)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(err)?;
        Ok(rows)
    }

    pub fn wallpaper_import(&self, id: &str, path: &str, title: &str) -> Res<()> {
        self.db
            .lock()
            .execute("INSERT OR REPLACE INTO wallpapers(id,path,title) VALUES(?1,?2,?3)", [id, path, title])
            .map_err(err)?;
        Ok(())
    }

    pub fn wallpaper_favourite(&self, id: &str, on: bool) -> Res<()> {
        self.db
            .lock()
            .execute(
                "INSERT INTO wallpapers(id,favourite) VALUES(?1,?2) ON CONFLICT(id) DO UPDATE SET favourite=?2",
                params![id, on],
            )
            .map_err(err)?;
        Ok(())
    }

    pub fn wallpaper_remove(&self, id: &str) -> Res<()> {
        self.db.lock().execute("DELETE FROM wallpapers WHERE id=?1", [id]).map_err(err)?;
        Ok(())
    }
}

/// Encrypts for this Windows account, so a copied database is useless elsewhere.
pub fn protect(data: &[u8], on: bool) -> Res<Vec<u8>> {
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::*;
    unsafe {
        let input = CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut _ };
        let mut out = CRYPT_INTEGER_BLOB::default();
        if on {
            CryptProtectData(&input, None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut out).map_err(err)?;
        } else {
            CryptUnprotectData(&input, None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut out).map_err(err)?;
        }
        let v = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
        let _ = LocalFree(Some(HLOCAL(out.pbData as *mut _)));
        Ok(v)
    }
}

#[tauri::command]
pub fn settings_get(store: State<Store>) -> Value {
    (*store.settings()).clone()
}

#[tauri::command(async)]
pub fn settings_patch(app: AppHandle, store: State<Store>, patch: Value) -> Res<()> {
    let before = store.settings();
    let after = store.patch(&patch)?;
    crate::settings_changed(&app, &before, &after)
}

#[tauri::command(async)]
pub fn settings_reset(app: AppHandle, store: State<Store>, module: Option<String>) -> Res<()> {
    if module.is_none() {
        crate::backup::before(&app);
    }
    let before = store.settings();
    let after = store.reset(module.as_deref())?;
    crate::settings_changed(&app, &before, &after)
}

#[tauri::command(async)]
pub fn records_list(store: State<Store>, kind: String) -> Res<Vec<Value>> {
    store.records(&kind)
}

#[tauri::command(async)]
pub fn record_put(app: AppHandle, store: State<Store>, kind: String, id: String, data: Value) -> Res<()> {
    store.put_record(&kind, &id, &data)?;
    changed(&app, kind)
}

/// Several at once, announced once.
#[tauri::command(async)]
pub fn records_put(app: AppHandle, store: State<Store>, kind: String, rows: Vec<Value>) -> Res<()> {
    let mut db = store.db.lock();
    let tx = db.transaction().map_err(err)?;
    for mut r in rows {
        let Some(id) = r.as_object_mut().and_then(|o| o.remove("id")) else { continue };
        tx.execute("INSERT INTO records(id,kind,json) VALUES(?1,?2,?3) ON CONFLICT(id) DO UPDATE SET json=?3, updated=unixepoch()", params![id.as_str(), kind, r.to_string()])
            .map_err(err)?;
    }
    tx.commit().map_err(err)?;
    drop(db);
    changed(&app, kind)
}

pub fn changed(app: &AppHandle, kind: String) -> Res<()> {
    if kind == "plan" {
        app.state::<crate::reminders::Reminders>().wake();
    }
    app.emit("records:changed", kind).map_err(err)
}

// Canvases are large and opened one at a time, so they have a table of their own.

#[derive(Serialize)]
pub struct CanvasRow {
    id: String,
    name: String,
    paper: String,
    thumb: Option<String>,
    updated: i64,
}

#[tauri::command(async)]
pub fn canvas_list(store: State<Store>) -> Res<Vec<CanvasRow>> {
    let db = store.db.lock();
    let mut q = db.prepare_cached("SELECT id,name,paper,thumb,updated FROM canvases ORDER BY updated DESC, rowid DESC").map_err(err)?;
    let rows = q
        .query_map([], |r| Ok(CanvasRow { id: r.get(0)?, name: r.get(1)?, paper: r.get(2)?, thumb: r.get(3)?, updated: r.get(4)? }))
        .map_err(err)?
        .collect::<Result<_, _>>()
        .map_err(err)?;
    Ok(rows)
}

#[tauri::command(async)]
pub fn canvas_get(store: State<Store>, id: String) -> Res<Option<String>> {
    store.db.lock().query_row("SELECT doc FROM canvases WHERE id=?1", [id], |r| r.get(0)).optional().map_err(err)
}

#[tauri::command(async)]
pub fn canvas_put(store: State<Store>, id: String, name: String, paper: String, thumb: Option<String>, doc: String) -> Res<()> {
    store
        .db
        .lock()
        .execute(
            "INSERT INTO canvases(id,name,paper,thumb,doc) VALUES(?1,?2,?3,?4,?5)
             ON CONFLICT(id) DO UPDATE SET name=?2, paper=?3, thumb=?4, doc=?5, updated=unixepoch()",
            params![id, name, paper, thumb, doc],
        )
        .map(drop)
        .map_err(err)
}

#[tauri::command(async)]
pub fn canvas_delete(store: State<Store>, id: String) -> Res<()> {
    store.db.lock().execute("DELETE FROM canvases WHERE id=?1", [id]).map(drop).map_err(err)
}

#[tauri::command(async)]
pub fn record_delete(app: AppHandle, store: State<Store>, kind: String, id: String) -> Res<()> {
    store.delete_record(&kind, &id)?;
    changed(&app, kind)
}

#[derive(Serialize)]
pub struct LogRow {
    id: i64,
    #[serde(rename = "ref")]
    reference: String,
    day: String,
    value: f64,
    at: i64,
}

#[tauri::command(async)]
pub fn log_range(store: State<Store>, kind: String, from: String, to: String) -> Res<Vec<LogRow>> {
    let db = store.db.lock();
    let mut q = db
        .prepare_cached("SELECT id,ref,day,value,at FROM log WHERE kind=?1 AND day BETWEEN ?2 AND ?3 ORDER BY at, id")
        .map_err(err)?;
    let rows = q
        .query_map([kind, from, to], |r| {
            Ok(LogRow { id: r.get(0)?, reference: r.get(1)?, day: r.get(2)?, value: r.get(3)?, at: r.get(4)? })
        })
        .map_err(err)?
        .collect::<Result<_, _>>()
        .map_err(err)?;
    Ok(rows)
}

#[tauri::command(async)]
pub fn log_add(app: AppHandle, store: State<Store>, kind: String, reference: String, day: String, value: f64) -> Res<i64> {
    let id = store.log_add(&kind, &reference, &day, value)?;
    app.emit("log:changed", kind).map_err(err)?;
    Ok(id)
}

#[tauri::command(async)]
pub fn log_remove(app: AppHandle, store: State<Store>, kind: String, id: i64) -> Res<()> {
    store
        .db
        .lock()
        .execute("DELETE FROM log WHERE id=?1 AND kind=?2", params![id, kind])
        .map_err(err)?;
    app.emit("log:changed", kind).map_err(err)
}

/// Settings plus the widget layout. User content such as notes and tasks is deliberately left out.
/// Settings that belong to this PC and its owner rather than to the look: they never leave in an export, and a
/// file never sets them. Dock items start programs, `general` changes Windows, and weather holds a home city.
const PERSONAL: [(&str, &str); 24] = [
    ("dock", "items"),
    ("performance", "power"),
    ("recording", "folder"),
    ("blocking", "enabled"),
    ("blocking", "now"),
    ("blocking", "sites"),
    ("blocking", "schedule"),
    ("general", "launchAtStartup"),
    ("general", "autoHideTaskbar"),
    ("general", "hideTaskbar"),
    ("general", "onboarded"),
    ("weather", "place"),
    ("weather", "lat"),
    ("weather", "lon"),
    // Each of these reads messages or contacts a service, so only the person at this PC turns it on.
    ("notifications", "enabled"),
    ("music", "lyrics"),
    ("discord", "enabled"),
    ("discord", "clientId"),
    ("spotify", "enabled"),
    ("spotify", "clientId"),
    ("clipboard", "enabled"),
    ("clipboard", "ignore"),
    ("files", "enabled"),
    ("files", "skip"),
];

fn portable(mut settings: Value) -> Value {
    for (module, key) in PERSONAL {
        if let Some(m) = settings.get_mut(module).and_then(Value::as_object_mut) {
            m.remove(key);
        }
    }
    // The same keys inside a monitor's own overrides.
    for m in settings.get_mut("monitors").and_then(Value::as_object_mut).into_iter().flat_map(|m| m.values_mut()) {
        if let Some(d) = m.get_mut("dock").and_then(Value::as_object_mut) {
            d.remove("items");
        }
    }
    settings
}

/// Contents people typed or chose inside a widget. They stay on this PC.
const CONTENT: [&str; 3] = ["text", "title", "images"];

fn layout_only(mut widget: Value) -> Value {
    if let Some(c) = widget.get_mut("config").and_then(Value::as_object_mut) {
        CONTENT.iter().for_each(|k| drop(c.remove(*k)));
    }
    widget
}

impl Store {
    /// Replaces the widget layout. Widgets holding notes, names or pictures are kept, and ones made for a display
    /// this PC has never had go to `primary`.
    fn import_widgets(&self, widgets: &[Value], primary: &str) -> Res<()> {
        let mut db = self.db.lock();
        let tx = db.transaction().map_err(err)?;
        tx.execute(
            "DELETE FROM records WHERE kind='widget' AND coalesce(json_extract(json,'$.config.text'),'')=''
             AND coalesce(json_extract(json,'$.config.title'),'')=''
             AND coalesce(json_array_length(json,'$.config.images'),0)=0",
            [],
        )
        .map_err(err)?;
        for w in widgets.iter().filter(|w| w.is_object()) {
            let Some(id) = w["id"].as_str() else { continue };
            let mut w = layout_only(w.clone());
            let known: bool = tx
                .query_row("SELECT EXISTS(SELECT 1 FROM monitors WHERE key=?1)", [w["monitor"].as_str().unwrap_or("")], |r| r.get(0))
                .map_err(err)?;
            if !known {
                w["monitor"] = json!(primary);
            }
            // An id that already belongs to a note or task is left alone.
            tx.execute("INSERT OR IGNORE INTO records(id,kind,json) VALUES(?1,'widget',?2)", params![id, w.to_string()])
                .map_err(err)?;
        }
        tx.commit().map_err(err)
    }
}

/// What the settings become after importing `file` over `current`.
fn imported(file: &Value, current: &Value) -> Value {
    let mut next = portable(sanitize(file, &defaults()));
    for (module, key) in PERSONAL {
        if let (Some(v), Some(root)) = (current.get(module).and_then(|m| m.get(key)), next.as_object_mut()) {
            root.entry(module).or_insert_with(|| json!({}))[key] = v.clone();
        }
    }
    next
}

#[tauri::command(async)]
pub fn config_export(store: State<Store>, path: String) -> Res<()> {
    let doc = json!({
        "aura": 1,
        "settings": portable(store.overrides.lock().clone()),
        "widgets": store.records("widget")?.into_iter().map(layout_only).collect::<Vec<_>>(),
    });
    std::fs::write(path, serde_json::to_string_pretty(&doc).map_err(err)?).map_err(err)
}

#[tauri::command(async)]
pub fn config_import(app: AppHandle, store: State<Store>, path: String) -> Res<()> {
    let doc: Value = serde_json::from_str(&std::fs::read_to_string(path).map_err(err)?)
        .map_err(|_| "That file is not valid JSON.".to_string())?;
    if doc["aura"] != json!(1) || !doc["settings"].is_object() {
        return Err("That file is not an AURA configuration.".into());
    }
    crate::backup::before(&app);
    let before = store.settings();
    let next = imported(&doc["settings"], &store.overrides.lock());
    {
        let mut o = store.overrides.lock();
        store.commit(next.clone())?;
        *o = next;
    }
    if let Some(widgets) = doc["widgets"].as_array() {
        let primary = crate::monitors::all().into_iter().next().map(|m| m.key).unwrap_or_default();
        store.import_widgets(widgets, &primary)?;
        app.emit("records:changed", "widget").map_err(err)?;
    }
    crate::settings_changed(&app, &before, &store.settings())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp() -> Store {
        Store::open(Path::new(":memory:")).unwrap()
    }

    #[test]
    fn patch_merges_and_keeps_siblings() {
        let s = temp();
        s.patch(&json!({"dock": {"iconSize": 60}})).unwrap();
        s.patch(&json!({"dock": {"gap": 2}})).unwrap();
        assert_eq!(s.get("/dock/iconSize"), json!(60));
        assert_eq!(s.get("/dock/gap"), json!(2));
        assert_eq!(s.get("/dock/edge"), json!("bottom"));
    }

    #[test]
    fn imports_cannot_touch_this_pc_and_exports_do_not_describe_it() {
        let mine = json!({"dock": {"items": [{"target": "mine"}]}, "general": {"onboarded": true}, "weather": {"place": "Home", "lat": 1.0}, "theme": "snowfall"});
        let out = portable(mine.clone());
        assert!(!out.to_string().contains("Home") && !out.to_string().contains("mine"));
        assert_eq!(out["theme"], json!("snowfall"));
        let file = json!({"theme": "neon-rain", "dock": {"items": [{"target": "evil.exe"}]}, "general": {"launchAtStartup": true, "autoHideTaskbar": true},
            "monitors": {"m": {"dock": {"items": [{"target": "evil.exe"}]}}}});
        let next = imported(&file, &mine);
        assert!(!next.to_string().contains("evil"));
        assert_eq!(next["theme"], json!("neon-rain"));
        assert_eq!(next["dock"]["items"][0]["target"], json!("mine"));
        assert_eq!(next["general"], json!({"onboarded": true}));
        assert_eq!(next["weather"]["place"], json!("Home"));
    }

    #[test]
    fn importing_a_layout_keeps_notes_and_suits_this_pc() {
        let s = temp();
        s.seen_monitor("HERE", "Display 1");
        s.put_record("widget", "note", &json!({"kind": "notes", "monitor": "HERE", "config": {"text": "remember"}})).unwrap();
        s.put_record("widget", "clock", &json!({"kind": "clock", "monitor": "HERE", "config": {}})).unwrap();
        let shared: Vec<Value> = s.records("widget").unwrap().into_iter().map(layout_only).collect();
        assert!(!json!(shared).to_string().contains("remember"));
        let file = [json!({"id": "moon", "kind": "moon", "monitor": "ELSEWHERE", "config": {}}), json!({"id": "note", "kind": "notes", "monitor": "HERE", "config": {}})];
        s.import_widgets(&file, "HERE").unwrap();
        let now = s.records("widget").unwrap();
        assert_eq!(now.len(), 2);
        assert!(now.iter().any(|w| w["config"]["text"] == json!("remember")));
        assert!(now.iter().any(|w| w["kind"] == json!("moon") && w["monitor"] == json!("HERE")));
    }

    #[test]
    fn wrong_types_and_unknown_keys_are_dropped() {
        let s = temp();
        s.patch(&json!({"dock": {"iconSize": "big", "nope": 1}, "theme": 4})).unwrap();
        assert_eq!(s.get("/dock/iconSize"), defaults()["dock"]["iconSize"]);
        assert_eq!(s.get("/dock/nope"), Value::Null);
        assert_eq!(s.get("/theme"), json!("violet-hour"));
    }

    #[test]
    fn monitor_overrides_apply_to_one_monitor() {
        let s = temp();
        s.patch(&json!({"monitors": {"A": {"dock": {"edge": "left"}}}})).unwrap();
        assert_eq!(s.module_for("dock", "A")["edge"], json!("left"));
        assert_eq!(s.module_for("dock", "B")["edge"], json!("bottom"));
        s.patch(&json!({"monitors": {"B": {"dock": null}}})).unwrap();
        assert_eq!(s.module_for("dock", "B")["edge"], json!("bottom"));
        s.reset(Some("dock")).unwrap();
        assert_eq!(s.module_for("dock", "A")["edge"], json!("bottom"));
    }

    #[test]
    fn null_clears_an_override() {
        let s = temp();
        s.patch(&json!({"material": {"blur": 12}})).unwrap();
        s.patch(&json!({"material": {"blur": null}})).unwrap();
        assert_eq!(s.get("/material/blur"), Value::Null);
    }

    #[test]
    fn settings_survive_reopen() {
        let p = std::env::temp_dir().join(format!("aura-test-{}.db", std::process::id()));
        Store::open(&p).unwrap().patch(&json!({"theme": "neon-rain"})).unwrap();
        assert_eq!(Store::open(&p).unwrap().get("/theme"), json!("neon-rain"));
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn backup_keeps_the_first_value() {
        let s = temp();
        s.backup_once("w", "original").unwrap();
        s.backup_once("w", "ours").unwrap();
        assert_eq!(s.backup("w").as_deref(), Some("original"));
    }

    #[test]
    fn a_display_that_gains_a_device_path_keeps_its_setup() {
        let (plain, path) = (r"\\.\DISPLAY1", r"\\?\DISPLAY#AOC");
        let s = temp();
        s.adopt_monitor(&[plain]).unwrap();
        s.seen_monitor(plain, "Display 1");
        s.db.lock().execute("INSERT INTO records(id,kind,json) VALUES('w1','widget',?1)", [json!({"monitor": plain}).to_string()]).unwrap();
        s.backup_once(&format!("wallpaper:{plain}"), "original").unwrap();
        s.patch(&json!({"dock": {"monitor": plain}, "monitors": {plain: {"dock": {"edge": "left"}}}})).unwrap();
        s.adopt_monitor(&[path]).unwrap();
        assert_eq!(s.backup(&format!("wallpaper:{path}")).as_deref(), Some("original"));
        assert_eq!(s.get("/dock/monitor"), json!(path));
        assert_eq!(s.module_for("dock", path)["edge"], json!("left"));
        let w: String = s.db.lock().query_row("SELECT json_extract(json,'$.monitor') FROM records", [], |r| r.get(0)).unwrap();
        assert_eq!(w, path);
        // Two properly identified screens are different screens.
        s.adopt_monitor(&[r"\\?\DISPLAY#DELL"]).unwrap();
        assert_eq!(s.get("/dock/monitor"), json!(path));
    }
}
