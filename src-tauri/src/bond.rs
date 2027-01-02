//! How long you and the cat have known each other. Counts the minutes this PC is used while AURA runs, in steps of
//! five, one row a day. Nothing else about what you do is noted, and none of it leaves the PC.

use crate::shell;
use crate::store::{err, Res, Store};
use rusqlite::params;
use serde::Serialize;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};
use windows::Win32::System::SystemInformation::GetLocalTime;

const STEP: u32 = 5;

#[derive(Serialize, Debug, PartialEq)]
pub struct Day {
    day: String,
    minutes: f64,
    sessions: i64,
    meals: i64,
    pets: i64,
}

impl Store {
    /// Adds to the one row a day has, so a year of use is 365 rows.
    fn add_minutes(&self, day: &str, n: u32) -> Res<()> {
        let db = self.db.lock();
        if db.execute("UPDATE log SET value=value+?1, at=unixepoch() WHERE kind='active' AND day=?2", params![n, day]).map_err(err)? == 0 {
            db.execute("INSERT INTO log(kind,ref,day,value) VALUES('active','',?1,?2)", params![day, n]).map_err(err)?;
        }
        Ok(())
    }

    fn days(&self) -> Res<Vec<Day>> {
        let db = self.db.lock();
        let mut q = db
            .prepare_cached(
                "SELECT day, total(CASE WHEN kind='active' THEN value END), count(CASE WHEN kind='focus' AND ref IN ('work','custom') THEN 1 END),
                 count(CASE WHEN kind='feed' THEN 1 END), count(CASE WHEN kind='pet' THEN 1 END) FROM log GROUP BY day ORDER BY day",
            )
            .map_err(err)?;
        let rows = q.query_map([], |r| Ok(Day { day: r.get(0)?, minutes: r.get(1)?, sessions: r.get(2)?, meals: r.get(3)?, pets: r.get(4)? })).map_err(err)?;
        rows.collect::<Result<_, _>>().map_err(err)
    }
}

pub fn start(app: AppHandle) {
    if crate::system::testing() {
        return;
    }
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(STEP as u64 * 60));
        if shell::idle_seconds() >= STEP * 60 {
            continue;
        }
        let t = unsafe { GetLocalTime() };
        let day = format!("{:04}-{:02}-{:02}", t.wYear, t.wMonth, t.wDay);
        match app.state::<Store>().add_minutes(&day, STEP) {
            Ok(()) => drop(app.emit("log:changed", "active")),
            Err(e) => eprintln!("[bond] {e}"),
        }
    });
}

#[tauri::command(async)]
pub fn bond_days(store: State<Store>) -> Res<Vec<Day>> {
    store.days()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_day_is_one_row() {
        let s = Store::open(std::path::Path::new(":memory:")).unwrap();
        for _ in 0..3 {
            s.add_minutes("2027-01-02", 5).unwrap();
        }
        s.log_add("focus", "work", "2027-01-02", 25.0).unwrap();
        s.log_add("focus", "short", "2027-01-02", 5.0).unwrap();
        s.log_add("feed", "milk", "2027-01-03", 1.0).unwrap();
        let d = s.days().unwrap();
        assert_eq!(d[0], Day { day: "2027-01-02".into(), minutes: 15.0, sessions: 1, meals: 0, pets: 0 });
        assert_eq!((d.len(), d[1].meals), (2, 1));
        assert_eq!(s.db.lock().query_row("SELECT count(*) FROM log WHERE kind='active'", [], |r| r.get::<_, i64>(0)).unwrap(), 1);
    }
}
