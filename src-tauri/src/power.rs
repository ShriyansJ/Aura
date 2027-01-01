//! Performance mode: Windows' high performance power plan, either always or only while a game fills the screen.
//! The plan in use before is recorded first and put back afterwards.

use crate::store::{err, Res, Store};
use serde::Serialize;
use tauri::{AppHandle, Manager};
use windows::core::GUID;
use windows::Win32::Foundation::{LocalFree, ERROR_SUCCESS, HLOCAL};
use windows::Win32::System::Power::*;

const HIGH: GUID = GUID::from_u128(0x8c5e7fda_e8bf_4a96_9a85_a6e23a8c635c);
const KEY: &str = "power-plan";

#[derive(Serialize, Clone)]
pub struct View {
    /// `off`, `games` or `on`.
    mode: String,
    /// Whether AURA is holding the plan right now.
    active: bool,
    /// Some laptops have no high performance plan.
    available: bool,
}

unsafe fn current() -> Option<GUID> {
    let mut p = std::ptr::null_mut();
    (PowerGetActiveScheme(None, &mut p) == ERROR_SUCCESS).then_some(())?;
    let g = *p;
    let _ = LocalFree(Some(HLOCAL(p as *mut _)));
    Some(g)
}
unsafe fn plans() -> Vec<GUID> {
    let mut out = vec![];
    loop {
        let mut g = GUID::zeroed();
        let mut n = size_of::<GUID>() as u32;
        if PowerEnumerate(None, None, None, ACCESS_SCHEME, out.len() as u32, Some(&mut g as *mut _ as *mut u8), &mut n) != ERROR_SUCCESS {
            return out;
        }
        out.push(g);
    }
}

pub fn view(store: &Store) -> View {
    View { mode: store.get("/performance/power").as_str().unwrap_or("off").into(), active: store.backup(KEY).is_some(), available: unsafe { plans() }.contains(&HIGH) }
}

/// What to do, given the plan recorded earlier and the one in use. A plan the user picked meanwhile is left alone.
#[derive(PartialEq, Debug)]
enum Step {
    Nothing,
    Raise,
    PutBack(u128),
    Forget,
}
fn step(wanted: bool, recorded: Option<u128>, now: u128) -> Step {
    let high = HIGH.to_u128();
    match (wanted, recorded) {
        (true, None) if now != high => Step::Raise,
        (false, Some(old)) if now == high => Step::PutBack(old),
        (false, Some(_)) => Step::Forget,
        _ => Step::Nothing,
    }
}

fn apply(store: &Store, wanted: bool) -> Res<()> {
    unsafe {
        let now = current().ok_or("Windows did not say which power plan is in use.")?.to_u128();
        let recorded = store.backup(KEY).and_then(|s| u128::from_str_radix(&s, 16).ok());
        match step(wanted, recorded, now) {
            Step::Raise if plans().contains(&HIGH) => {
                store.backup_once(KEY, &format!("{now:x}"))?;
                if !crate::system::hands_off("power plan: high performance") {
                    PowerSetActiveScheme(None, Some(&HIGH)).ok().map_err(err)?;
                }
            }
            Step::PutBack(old) => {
                if !crate::system::hands_off("power plan: as before") {
                    PowerSetActiveScheme(None, Some(&GUID::from_u128(old))).ok().map_err(err)?;
                }
                store.backup_clear(KEY);
            }
            Step::Forget => {
                crate::system::hands_off("power plan: as before");
                store.backup_clear(KEY);
            }
            _ => {}
        }
    }
    Ok(())
}

/// Called when the setting changes, and when a game starts or ends.
pub fn sync(app: &AppHandle) {
    let store = app.state::<Store>();
    let wanted = match store.get("/performance/power").as_str() {
        Some("on") => true,
        Some("games") => crate::shell::shell_state().fullscreen.is_some(),
        _ => false,
    };
    if let Err(e) = apply(&store, wanted) {
        eprintln!("[power] {e}");
    }
    use tauri::Emitter;
    let _ = app.emit("power:changed", view(&store));
}

pub fn release(store: &Store) -> Res<()> {
    apply(store, false)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn the_plan_before_comes_back() {
        let high = HIGH.to_u128();
        assert_eq!(step(true, None, 5), Step::Raise);
        assert_eq!(step(true, Some(5), high), Step::Nothing);
        assert_eq!(step(false, Some(5), high), Step::PutBack(5));
        // Already on high performance before AURA: nothing to change or undo.
        assert_eq!(step(true, None, high), Step::Nothing);
        assert_eq!(step(false, None, high), Step::Nothing);
        // The user picked another plan while it was on.
        assert_eq!(step(false, Some(5), 7), Step::Forget);
    }

    #[test]
    fn plans_are_listed() {
        unsafe {
            let all = plans();
            assert!(all.contains(&current().unwrap()), "{all:?}");
            println!("high performance available: {}", all.contains(&HIGH));
        }
    }
}
