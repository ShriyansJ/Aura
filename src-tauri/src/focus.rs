//! Focus timer. Runs here so it is exact and independent of any window; pages derive the countdown from `ends`.

use crate::store::{err, Res, Store};
use parking_lot::{Condvar, Mutex};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct Session {
    /// `work`, `short`, `long` or `custom`.
    pub mode: String,
    pub total_ms: u64,
    /// Wall-clock end while running.
    pub ends: Option<u64>,
    /// Time left while paused.
    pub left_ms: u64,
    pub day: String,
    pub label: String,
}

#[derive(Clone)]
pub struct Focus(Arc<(Mutex<Option<Session>>, Condvar)>);

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

impl Session {
    fn left(&self, now: u64) -> u64 {
        self.ends.map_or(self.left_ms, |e| e.saturating_sub(now))
    }
    fn pause(&mut self, now: u64) {
        self.left_ms = self.left(now);
        self.ends = None;
    }
    fn resume(&mut self, now: u64) {
        if self.ends.is_none() {
            self.ends = Some(now + self.left_ms);
        }
    }
}

impl Focus {
    pub fn start(app: AppHandle) -> Self {
        let saved = app
            .state::<Store>()
            .records("focus")
            .ok()
            .and_then(|v| v.into_iter().next())
            .and_then(|v| serde_json::from_value(v["session"].clone()).ok());
        let f = Focus(Arc::new((Mutex::new(saved), Condvar::new())));
        let inner = f.0.clone();
        std::thread::spawn(move || loop {
            let mut s = inner.0.lock();
            match s.as_ref().and_then(|x| x.ends) {
                None => inner.1.wait(&mut s),
                Some(end) => {
                    let n = now();
                    if n < end {
                        // Short waits keep it right across sleep and clock changes.
                        inner.1.wait_for(&mut s, Duration::from_millis((end - n).min(30_000)));
                        continue;
                    }
                    let done = s.take();
                    drop(s);
                    if let Some(d) = done {
                        let store = app.state::<Store>();
                        let _ = store.log_add("focus", &d.mode, &d.day, d.total_ms as f64 / 60000.0);
                        let _ = store.put_record("focus", "focus", &json!({"session": null}));
                        let _ = app.emit("log:changed", "focus");
                        let _ = app.emit("focus:changed", None::<Session>);
                        let _ = app.emit("focus:finished", &d);
                        app.state::<crate::blocker::Blocker>().wake();
                    }
                }
            }
        });
        f
    }

    /// True during a running work session, not during breaks.
    pub fn working(&self) -> bool {
        self.0 .0.lock().as_ref().is_some_and(|s| s.ends.is_some() && matches!(s.mode.as_str(), "work" | "custom"))
    }

    fn update(&self, app: &AppHandle, f: impl FnOnce(&mut Option<Session>)) -> Res<()> {
        let snapshot = {
            let mut s = self.0 .0.lock();
            f(&mut s);
            s.clone()
        };
        self.0 .1.notify_all();
        app.state::<Store>().put_record("focus", "focus", &json!({"session": snapshot}))?;
        app.state::<crate::blocker::Blocker>().wake();
        app.emit("focus:changed", snapshot).map_err(err)
    }
}

#[tauri::command]
pub fn focus_get(f: State<Focus>) -> Option<Session> {
    f.0 .0.lock().clone()
}

#[tauri::command(async)]
pub fn focus_start(app: AppHandle, f: State<Focus>, mode: String, minutes: f64, day: String, label: String) -> Res<()> {
    let total = (minutes.clamp(0.05, 600.0) * 60000.0) as u64;
    f.update(&app, |s| {
        *s = Some(Session { mode, total_ms: total, ends: Some(now() + total), left_ms: total, day, label })
    })
}

#[tauri::command(async)]
pub fn focus_toggle(app: AppHandle, f: State<Focus>) -> Res<()> {
    f.update(&app, |s| {
        if let Some(s) = s {
            if s.ends.is_some() { s.pause(now()) } else { s.resume(now()) }
        }
    })
}

#[tauri::command(async)]
pub fn focus_reset(app: AppHandle, f: State<Focus>) -> Res<()> {
    f.update(&app, |s| *s = None)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pausing_keeps_remaining_time() {
        let mut s = Session {
            mode: "work".into(), total_ms: 1000, ends: Some(5000), left_ms: 1000, day: "".into(), label: "".into(),
        };
        s.pause(4400);
        assert_eq!((s.left_ms, s.ends), (600, None));
        assert_eq!(s.left(9999), 600);
        s.resume(10000);
        assert_eq!(s.ends, Some(10600));
        assert_eq!(s.left(20000), 0);
    }
}
