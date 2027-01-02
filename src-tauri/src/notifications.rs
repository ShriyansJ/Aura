//! Notifications other apps send, read through Windows' own listener with the user's permission. WhatsApp, Telegram
//! and every other app arrive this way, so none of them needs a sign-in here.

use crate::dock;
use crate::focus::Focus;
use crate::monitors::hash;
use crate::store::{err, Res, Store};
use crate::{shell, surfaces};
use parking_lot::Mutex;
use rusqlite::{params, OptionalExtension};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::sync::atomic::Ordering;
use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
use std::time::{Duration, Instant, SystemTime};
use tauri::{AppHandle, Emitter, Manager, State};
use windows::UI::Notifications::Management::{UserNotificationListener as Listener, UserNotificationListenerAccessStatus as Access};
use windows::UI::Notifications::{KnownNotificationBindings, NotificationKinds, UserNotification};

#[derive(Serialize, Clone, PartialEq, Debug)]
pub struct Note {
    pub id: i64,
    /// App id, as Windows knows it.
    pub app: String,
    pub name: String,
    pub title: String,
    pub body: String,
    pub icon: Option<String>,
    /// From a messaging app rather than any other program.
    pub message: bool,
    /// Unix time in ms.
    pub at: i64,
    pub read: bool,
}

/// What the user decided for one app. Apps appear here once they have sent something.
#[derive(Serialize, Clone, PartialEq, Debug)]
pub struct Rule {
    pub app: String,
    pub name: String,
    pub icon: Option<String>,
    pub message: bool,
    pub allow: bool,
    pub preview: bool,
    pub sound: bool,
    /// Gets through focus sessions, stays until dismissed.
    pub priority: bool,
}

#[derive(Serialize, Clone)]
struct Arrival {
    #[serde(flatten)]
    note: Note,
    popup: bool,
    priority: bool,
}

#[derive(Default)]
struct Now {
    access: &'static str,
    /// Windows ids on screen in its own centre, with our ids.
    known: HashMap<u32, i64>,
}

pub struct Notifier {
    tx: Mutex<Sender<()>>,
    now: Mutex<Now>,
}

/// Messaging apps, by the parts of their app id or name that do not change between versions.
pub fn is_message(app: &str, name: &str) -> bool {
    let s = format!("{app} {name}").to_lowercase();
    ["whatsapp", "telegram", "discord", "signal", "messenger", "slack", "msteams", "microsoft teams", "viber", "instagram"]
        .iter()
        .any(|k| s.contains(k))
}

impl Notifier {
    pub fn start(app: AppHandle) -> Self {
        let (tx, rx) = channel::<()>();
        std::thread::spawn(move || {
            unsafe {
                let _ = windows::Win32::System::Com::CoInitializeEx(None, windows::Win32::System::Com::COINIT_MULTITHREADED);
            }
            // The first wake comes once the app holds this module.
            let _ = rx.recv();
            let mut first = true;
            let mut stamp = None;
            let mut checked = Instant::now();
            loop {
                let store = app.state::<Store>();
                if !store.flag("/notifications/enabled") {
                    app.state::<Notifier>().now.lock().known.clear();
                    first = true;
                    if rx.recv().is_err() {
                        return;
                    }
                    continue;
                }
                let allowed = access(&app, first);
                // The change event needs a packaged app, so watch the file Windows keeps them in. That costs one file
                // lookup, and the supported API is only asked when something has happened.
                let s = written();
                if allowed && (first || s != stamp || checked.elapsed() > Duration::from_secs(30)) {
                    match sync(&app, first) {
                        Ok(()) => {
                            first = false;
                            stamp = s;
                            checked = Instant::now();
                        }
                        Err(e) => eprintln!("[notifications] {e}"),
                    }
                }
                let wait = if allowed { 600 } else { 5000 };
                if let Err(RecvTimeoutError::Disconnected) = rx.recv_timeout(Duration::from_millis(wait)) {
                    return;
                }
            }
        });
        Self { tx: Mutex::new(tx), now: Mutex::new(Now { access: "unknown", ..Default::default() }) }
    }

    pub fn wake(&self) {
        let _ = self.tx.lock().send(());
    }
}

fn written() -> Option<(u64, SystemTime)> {
    let dir = std::env::var("LOCALAPPDATA").ok()?;
    let m = std::fs::metadata(format!(r"{dir}\Microsoft\Windows\Notifications\wpndatabase.db-wal")).ok()?;
    Some((m.len(), m.modified().ok()?))
}

fn access(app: &AppHandle, ask: bool) -> bool {
    let read = || -> windows::core::Result<Access> {
        let l = Listener::Current()?;
        let a = l.GetAccessStatus()?;
        if a == Access::Unspecified && ask {
            return l.RequestAccessAsync()?.join();
        }
        Ok(a)
    };
    let a = match read() {
        Ok(Access::Allowed) => "allowed",
        Ok(Access::Denied) => "denied",
        Ok(_) => "unspecified",
        Err(_) => "unavailable",
    };
    let n = app.state::<Notifier>();
    let changed = std::mem::replace(&mut n.now.lock().access, a) != a;
    if changed {
        let _ = app.emit("notify:access", a);
    }
    a == "allowed"
}

fn sync(app: &AppHandle, first: bool) -> Res<()> {
    let list = Listener::Current()
        .and_then(|l| l.GetNotificationsAsync(NotificationKinds::Toast))
        .and_then(|o| o.join())
        .map_err(err)?;
    let store = app.state::<Store>();
    let state = app.state::<Notifier>();
    let mut live = HashSet::new();
    let mut fresh = vec![];
    for n in &list {
        let Ok(id) = n.Id() else { continue };
        live.insert(id);
        if !state.now.lock().known.contains_key(&id) {
            fresh.push((id, n));
        }
    }
    let gone: Vec<i64> = {
        let mut s = state.now.lock();
        let ids: Vec<u32> = s.known.keys().filter(|k| !live.contains(k)).copied().collect();
        ids.iter().filter_map(|k| s.known.remove(k)).filter(|id| *id > 0).collect()
    };
    fresh.sort_by_key(|(_, n)| n.CreationTime().map(|t| t.UniversalTime).unwrap_or(0));
    let mut changed = !gone.is_empty() || first;
    for (win, n) in fresh {
        // One that cannot be read is skipped for good, or it would be retried forever.
        let kept = accept(app, &store, win, &n, first).unwrap_or(0);
        state.now.lock().known.insert(win, kept);
        changed |= kept > 0;
    }
    if !gone.is_empty() {
        // Dismissed or opened in Windows, so it is dealt with here too.
        store.notes_read(&gone)?;
        app.emit("notify:gone", &gone).map_err(err)?;
    }
    if first {
        store.notes_prune(store.get("/notifications/keepDays").as_i64().unwrap_or(7))?;
    }
    if changed {
        app.emit("notify:changed", ()).map_err(err)?;
    }
    Ok(())
}

/// Stores a notification and shows it if it should be seen now. Returns its id here, or 0 when its app is muted.
fn accept(app: &AppHandle, store: &Store, win: u32, n: &UserNotification, old: bool) -> Res<i64> {
    let info = n.AppInfo().map_err(err)?;
    let id = info.AppUserModelId().map_err(err)?.to_string();
    // Tests only look at the apps they made up, never at the real notifications on the PC.
    #[cfg(debug_assertions)]
    if std::env::var("AURA_NOTIFY_ONLY").is_ok_and(|only| !id.starts_with(&only)) {
        return Ok(0);
    }
    let name = info.DisplayInfo().and_then(|d| d.DisplayName()).map(|s| s.to_string()).unwrap_or_default();
    let name = if name.is_empty() { id.clone() } else { name };
    let rule = match store.rule(&id)? {
        Some(r) => r,
        None => {
            let icon = icon(app, &id, &info);
            store.rule_add(&id, &name, icon.as_deref())?;
            app.emit("notify:apps", ()).map_err(err)?;
            store.rule(&id)?.ok_or("no rule")?
        }
    };
    if !rule.allow {
        return Ok(0);
    }
    let binding = n
        .Notification()
        .and_then(|x| x.Visual())
        .and_then(|v| v.GetBinding(&KnownNotificationBindings::ToastGeneric()?))
        .map_err(err)?;
    let mut lines = vec![];
    for t in binding.GetTextElements().map_err(err)? {
        let t = t.Text().map_err(err)?.to_string();
        if !t.trim().is_empty() {
            lines.push(t);
        }
    }
    let title = if lines.is_empty() { name.clone() } else { lines.remove(0) };
    let preview = rule.preview && store.flag("/notifications/preview");
    let mut note = Note {
        id: 0,
        message: rule.message,
        app: id,
        name,
        title,
        // With previews off the text is not even kept.
        body: if preview { lines.join("\n") } else { String::new() },
        icon: rule.icon.clone(),
        // Windows time counts 100ns ticks from 1601.
        at: n.CreationTime().map_err(err)?.UniversalTime / 10_000 - 11_644_473_600_000,
        read: false,
    };
    let (row, new) = store.note_add(win, &note)?;
    note.id = row;
    if new && !old {
        let popup = may_interrupt(app, store, rule.priority);
        if popup && rule.sound {
            play(store.get("/notifications/sound").as_str().unwrap_or("none"));
        }
        app.emit("notify:new", Arrival { note, popup, priority: rule.priority }).map_err(err)?;
    }
    Ok(row)
}

/// Whether something may appear right now, given games, focus sessions, do not disturb and a hidden desktop.
fn may_interrupt(app: &AppHandle, store: &Store, priority: bool) -> bool {
    let game = store.flag("/gaming/auto") && shell::shell_state().fullscreen.is_some();
    let quiet = store.flag("/notifications/quiet") || (store.flag("/notifications/quietFocus") && app.state::<Focus>().working());
    allowed_now(game, store.get("/gaming/notifications").as_str().unwrap_or("hide"), quiet, priority)
        && !surfaces::HIDDEN.load(Ordering::Relaxed)
}

pub fn allowed_now(game: bool, in_games: &str, quiet: bool, priority: bool) -> bool {
    let game_ok = !game || in_games == "all" || (in_games == "priority" && priority);
    game_ok && (!quiet || priority)
}

pub fn play(sound: &str) {
    use windows::core::PCWSTR;
    use windows::Win32::Media::Audio::{PlaySoundW, SND_ASYNC, SND_MEMORY, SND_NODEFAULT};
    static LAST: Mutex<Option<Instant>> = Mutex::new(None);
    let wav: &'static [u8] = match sound {
        "soft" => include_bytes!("../sounds/soft.wav"),
        "drop" => include_bytes!("../sounds/drop.wav"),
        "bell" => include_bytes!("../sounds/bell.wav"),
        _ => return,
    };
    // Several at once make one sound.
    let mut last = LAST.lock();
    if last.is_some_and(|t| t.elapsed() < Duration::from_millis(900)) {
        return;
    }
    *last = Some(Instant::now());
    unsafe {
        let _ = PlaySoundW(PCWSTR(wav.as_ptr() as *const u16), None, SND_MEMORY | SND_ASYNC | SND_NODEFAULT);
    }
}

fn icon(app: &AppHandle, id: &str, info: &windows::ApplicationModel::AppInfo) -> Option<String> {
    if let Ok(p) = dock::icon_for(app.clone(), format!(r"shell:AppsFolder\{id}")) {
        return Some(p);
    }
    use windows::Storage::Streams::DataReader;
    let size = windows::Foundation::Size { Width: 64.0, Height: 64.0 };
    let stream = info.DisplayInfo().ok()?.GetLogo(size).ok()?.OpenReadAsync().ok()?.join().ok()?;
    let n = stream.Size().ok().filter(|n| (1..4_000_000).contains(n))? as u32;
    let reader = DataReader::CreateDataReader(&stream).ok()?;
    reader.LoadAsync(n).ok()?.join().ok()?;
    let mut bytes = vec![0u8; n as usize];
    reader.ReadBytes(&mut bytes).ok()?;
    let file = app.path().app_local_data_dir().ok()?.join("icons").join(format!("{}.png", hash(&format!("notify {id}"))));
    std::fs::write(&file, bytes).ok()?;
    Some(file.to_string_lossy().into())
}

impl Store {
    fn rule(&self, app: &str) -> Res<Option<Rule>> {
        self.db
            .lock()
            .query_row("SELECT app,name,icon,allow,preview,sound,priority FROM notify_apps WHERE app=?1", [app], rule_row)
            .optional()
            .map_err(err)
    }

    fn rule_add(&self, app: &str, name: &str, icon: Option<&str>) -> Res<()> {
        self.db
            .lock()
            .execute("INSERT OR IGNORE INTO notify_apps(app,name,icon) VALUES(?1,?2,?3)", params![app, name, icon])
            .map(drop)
            .map_err(err)
    }

    /// The row's id and whether it is new. Windows keeps showing the same ones after a restart.
    fn note_add(&self, win: u32, n: &Note) -> Res<(i64, bool)> {
        let db = self.db.lock();
        let new = db
            .execute(
                "INSERT OR IGNORE INTO notes(win,app,title,body,message,at) VALUES(?1,?2,?3,?4,?5,?6)",
                params![win, n.app, n.title, n.body, n.message, n.at],
            )
            .map_err(err)?
            > 0;
        let id = db
            .query_row("SELECT id FROM notes WHERE win=?1 AND app=?2 AND at=?3", params![win, n.app, n.at], |r| r.get(0))
            .map_err(err)?;
        Ok((id, new))
    }

    fn notes_read(&self, ids: &[i64]) -> Res<()> {
        let db = self.db.lock();
        for id in ids {
            db.execute("UPDATE notes SET read=1 WHERE id=?1", [id]).map_err(err)?;
        }
        Ok(())
    }

    fn notes_prune(&self, days: i64) -> Res<()> {
        self.db
            .lock()
            .execute("DELETE FROM notes WHERE at < (unixepoch() - ?1 * 86400) * 1000", [days.clamp(1, 365)])
            .map(drop)
            .map_err(err)
    }

    fn notes(&self, limit: u32) -> Res<Vec<Note>> {
        let db = self.db.lock();
        let mut q = db
            .prepare_cached(
                "SELECT n.id,n.app,a.name,n.title,n.body,a.icon,n.message,n.at,n.read FROM notes n
                 JOIN notify_apps a ON a.app=n.app ORDER BY n.at DESC, n.id DESC LIMIT ?1",
            )
            .map_err(err)?;
        let rows = q
            .query_map([limit], |r| {
                Ok(Note {
                    id: r.get(0)?,
                    app: r.get(1)?,
                    name: r.get(2)?,
                    title: r.get(3)?,
                    body: r.get(4)?,
                    icon: r.get(5)?,
                    message: r.get(6)?,
                    at: r.get(7)?,
                    read: r.get(8)?,
                })
            })
            .map_err(err)?
            .collect::<Result<_, _>>()
            .map_err(err)?;
        Ok(rows)
    }
}

fn rule_row(r: &rusqlite::Row) -> rusqlite::Result<Rule> {
    let (app, name): (String, String) = (r.get(0)?, r.get(1)?);
    Ok(Rule {
        message: is_message(&app, &name),
        app,
        name,
        icon: r.get(2)?,
        allow: r.get(3)?,
        preview: r.get(4)?,
        sound: r.get(5)?,
        priority: r.get(6)?,
    })
}

#[tauri::command]
pub fn notify_access(n: State<Notifier>) -> &'static str {
    n.now.lock().access
}

#[tauri::command(async)]
pub fn notify_list(store: State<Store>) -> Res<Vec<Note>> {
    store.notes(200)
}

#[tauri::command(async)]
pub fn notify_apps(store: State<Store>) -> Res<Vec<Rule>> {
    let db = store.db.lock();
    let mut q = db
        .prepare("SELECT app,name,icon,allow,preview,sound,priority FROM notify_apps ORDER BY name COLLATE NOCASE")
        .map_err(err)?;
    let rows = q.query_map([], rule_row).map_err(err)?.collect::<Result<_, _>>().map_err(err)?;
    Ok(rows)
}

#[tauri::command(async)]
pub fn notify_app_set(app: AppHandle, store: State<Store>, id: String, key: String, on: bool) -> Res<()> {
    let column = ["allow", "preview", "sound", "priority"].into_iter().find(|c| *c == key).ok_or("unknown choice")?;
    store.db.lock().execute(&format!("UPDATE notify_apps SET {column}=?2 WHERE app=?1"), params![id, on]).map_err(err)?;
    app.emit("notify:apps", ()).map_err(err)
}

/// Marks as read: one app's, or everything.
#[tauri::command(async)]
pub fn notify_read(app: AppHandle, store: State<Store>, ids: Option<Vec<i64>>) -> Res<()> {
    match ids {
        Some(ids) => store.notes_read(&ids)?,
        None => drop(store.db.lock().execute("UPDATE notes SET read=1", []).map_err(err)?),
    }
    app.emit("notify:changed", ()).map_err(err)
}

/// Takes ours and the same ones out of the Windows notification centre.
fn forget(app: &AppHandle, ids: Option<&[i64]>) {
    let n = app.state::<Notifier>();
    let wins: Vec<u32> = {
        let s = n.now.lock();
        s.known.iter().filter(|(_, id)| **id > 0 && ids.is_none_or(|l| l.contains(id))).map(|(w, _)| *w).collect()
    };
    if let Ok(l) = Listener::Current() {
        wins.iter().for_each(|w| drop(l.RemoveNotification(*w)));
    }
}

#[tauri::command(async)]
pub fn notify_remove(app: AppHandle, store: State<Store>, ids: Option<Vec<i64>>) -> Res<()> {
    forget(&app, ids.as_deref());
    {
        let db = store.db.lock();
        match &ids {
            Some(l) => {
                for id in l {
                    db.execute("DELETE FROM notes WHERE id=?1", [id]).map_err(err)?;
                }
            }
            None => drop(db.execute("DELETE FROM notes", []).map_err(err)?),
        }
    }
    app.emit("notify:changed", ()).map_err(err)
}

/// Opens the app that sent it. Windows does not let another program open the exact conversation.
#[tauri::command(async)]
pub fn notify_open(app: AppHandle, store: State<Store>, id: i64) -> Res<()> {
    let target: String = store
        .db
        .lock()
        .query_row("SELECT app FROM notes WHERE id=?1", [id], |r| r.get(0))
        .optional()
        .map_err(err)?
        .ok_or("That notification is gone.")?;
    store.notes_read(&[id])?;
    forget(&app, Some(&[id]));
    app.emit("notify:changed", ()).map_err(err)?;
    dock::open_app(&target)
}

/// Shows an example, so the corner, duration and sound can be judged.
#[tauri::command(async)]
pub fn notify_test(app: AppHandle, store: State<Store>) -> Res<()> {
    play(store.get("/notifications/sound").as_str().unwrap_or("none"));
    let at = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0);
    let note = Note {
        id: -at,
        app: "aura".into(),
        name: "AURA".into(),
        title: "This is a test".into(),
        body: "Notifications will look like this.".into(),
        icon: None,
        message: false,
        at,
        read: true,
    };
    app.emit("notify:new", Arrival { note, popup: true, priority: false }).map_err(err)
}

/// Windows' own pages for notification access and banners. Only these two can be opened.
#[tauri::command(async)]
pub fn notify_settings(page: String) -> Res<()> {
    dock::open_uri(if page == "access" { "ms-settings:privacy-notifications" } else { "ms-settings:notifications" })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn games_and_focus_hold_notifications_back() {
        assert!(allowed_now(false, "hide", false, false));
        assert!(!allowed_now(true, "hide", false, true));
        assert!(allowed_now(true, "priority", false, true));
        assert!(!allowed_now(true, "priority", false, false));
        assert!(!allowed_now(false, "hide", true, false));
        assert!(allowed_now(false, "hide", true, true));
    }

    #[test]
    fn messaging_apps_are_recognised() {
        assert!(is_message("5319275A.WhatsAppDesktop_cv1g1gvanyjgm!App", "WhatsApp"));
        assert!(is_message("TelegramMessengerLLP.TelegramDesktop_t4vj0pshhgkwm!Telegram.TelegramDesktop.Store", "Telegram"));
        assert!(!is_message("Microsoft.ScreenSketch_8wekyb3d8bbwe!App", "Snipping Tool"));
    }

    #[test]
    fn history_does_not_repeat_and_forgets_old_ones() {
        let s = Store::open(std::path::Path::new(":memory:")).unwrap();
        s.rule_add("a", "App", None).unwrap();
        let now = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).unwrap().as_millis() as i64;
        let n = |at| Note { id: 0, app: "a".into(), name: "App".into(), title: "t".into(), body: "b".into(), icon: None, message: false, at, read: false };
        let (id, new) = s.note_add(7, &n(now)).unwrap();
        assert!(new);
        assert_eq!(s.note_add(7, &n(now)).unwrap(), (id, false));
        s.note_add(8, &n(now - 9 * 86_400_000)).unwrap();
        s.notes_prune(7).unwrap();
        s.notes_read(&[id]).unwrap();
        let all = s.notes(50).unwrap();
        assert_eq!((all.len(), all[0].read), (1, true));
    }
}
