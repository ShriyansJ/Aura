//! Reminders from the planner. They run here, so they arrive with every window closed.

use crate::store::{err, Res, Store};
use crate::surfaces::{Engine, Job};
use parking_lot::{Condvar, Mutex};
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State};

/// One that came due while the PC was off is still worth a mention for this long.
const LATE: i64 = 24 * 3600 * 1000;

#[derive(Default)]
struct Shared {
    due: Vec<Value>,
    /// Counts wake-ups, so one that lands while plans are being read is not lost.
    woken: u64,
}

#[derive(Clone, Default)]
pub struct Reminders(Arc<(Mutex<Shared>, Condvar)>);

fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// Splits plans into the ones due now and the time of the next. `shown` records which time was already announced,
/// so moving a plan makes it remind again.
fn sort(plans: Vec<Value>, now: i64) -> (Vec<Value>, Option<i64>) {
    let mut due = vec![];
    let mut next = None;
    for p in plans {
        let Some(at) = p["remindAt"].as_i64() else { continue };
        if p["done"] == true || p["shown"].as_i64() == Some(at) || at < now - LATE {
            continue;
        }
        if at <= now {
            due.push(p);
        } else {
            next = Some(next.map_or(at, |n: i64| n.min(at)));
        }
    }
    (due, next)
}

impl Reminders {
    pub fn start(app: AppHandle) -> Self {
        let r = Reminders::default();
        let inner = r.0.clone();
        std::thread::spawn(move || loop {
            let woken = inner.0.lock().woken;
            let store = app.state::<Store>();
            let (due, next) = sort(store.records("plan").unwrap_or_default(), now());
            let ids = |l: &[Value]| l.iter().map(|p| (p["id"].clone(), p["remindAt"].clone())).collect::<Vec<_>>();
            let old = ids(&std::mem::replace(&mut inner.0.lock().due, due.clone()));
            if ids(&due) != old {
                let more = ids(&due).iter().any(|d| !old.contains(d));
                let _ = app.emit("remind:changed", due);
                app.state::<Engine>().request(Job::Reconcile);
                if more {
                    crate::notifications::play(store.get("/notifications/sound").as_str().unwrap_or("none"));
                }
            }
            let mut s = inner.0.lock();
            if s.woken != woken {
                continue;
            }
            // Short waits keep it right across sleep and clock changes. Without anything planned it only wakes on a change.
            match next {
                Some(at) => drop(inner.1.wait_for(&mut s, Duration::from_millis((at - now()).clamp(20, 30_000) as u64))),
                None => inner.1.wait(&mut s),
            }
        });
        r
    }

    /// Called whenever plans change.
    pub fn wake(&self) {
        self.0 .0.lock().woken += 1;
        self.0 .1.notify_all();
    }

    pub fn any(&self) -> bool {
        !self.0 .0.lock().due.is_empty()
    }
}

#[tauri::command]
pub fn reminders_due(r: State<Reminders>) -> Vec<Value> {
    r.0 .0.lock().due.clone()
}

/// Closes a reminder: for good, or for `minutes` more.
#[tauri::command(async)]
pub fn reminder_done(app: AppHandle, store: State<Store>, r: State<Reminders>, id: String, minutes: Option<i64>) -> Res<()> {
    let Some(mut p) = store.records("plan")?.into_iter().find(|p| p["id"] == id.as_str()) else { return Ok(()) };
    match minutes {
        Some(m) => p["remindAt"] = json!(now() + m.clamp(1, 1440) * 60_000),
        None => p["shown"] = p["remindAt"].clone(),
    }
    if let Some(o) = p.as_object_mut() {
        o.remove("id");
    }
    store.put_record("plan", &id, &p)?;
    r.wake();
    app.emit("records:changed", "plan").map_err(err)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn due_once_then_quiet() {
        let t = 1_000_000_000_000;
        let p = |id: &str, at: i64| json!({"id": id, "remindAt": at});
        let mut seen = p("seen", t - 5);
        seen["shown"] = json!(t - 5);
        let mut moved = p("moved", t - 5);
        moved["shown"] = json!(t - 900);
        let mut done = p("done", t - 5);
        done["done"] = json!(true);
        let (due, next) = sort(vec![p("now", t), seen, moved, done, p("old", t - LATE - 1), p("later", t + 50), p("soon", t + 20), json!({"id": "none"})], t);
        assert_eq!(due.iter().map(|d| d["id"].as_str().unwrap()).collect::<Vec<_>>(), ["now", "moved"]);
        assert_eq!(next, Some(t + 20));
    }
}
