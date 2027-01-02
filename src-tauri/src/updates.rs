//! Looks for a newer AURA among its GitHub releases, and installs it when asked to.
//!
//! Only installers signed with AURA's own key are accepted, whatever the release page says. Looking sends nothing
//! about this PC. Nothing is downloaded or installed until the person at the PC asks for it.

use crate::store::{err, Res, Store};
use crate::system;
use parking_lot::Mutex;
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_updater::{Error, Update, UpdaterExt};

#[derive(Serialize, Clone, Default, PartialEq, Debug)]
pub struct View {
    /// idle, checking, current, available, downloading, installing or failed
    status: &'static str,
    version: Option<String>,
    notes: Option<String>,
    /// Part downloaded, from 0 to 100.
    percent: u8,
    error: Option<String>,
}

#[derive(Default)]
pub struct Updates {
    now: Mutex<View>,
    found: Mutex<Option<Update>>,
    busy: AtomicBool,
}

fn show(app: &AppHandle, v: View) {
    let mut now = app.state::<Updates>().inner().now.lock();
    if *now != v {
        *now = v.clone();
        drop(now);
        let _ = app.emit("updates:changed", v);
    }
}

/// What went wrong, for someone who only pressed a button.
fn plain(e: Error) -> String {
    match e {
        Error::Reqwest(_) | Error::Network(_) => "Could not reach GitHub. Check the internet connection and try again.".into(),
        Error::ReleaseNotFound | Error::Serialization(_) => "GitHub has no update information right now. Try again later.".into(),
        Error::Minisign(_) | Error::Base64(_) | Error::SignatureUtf8(_) => {
            "That download was not signed by AURA, so it was thrown away.".into()
        }
        e => e.to_string(),
    }
}

fn finder(app: &AppHandle) -> Result<tauri_plugin_updater::Updater, Error> {
    let closing = app.clone();
    // The installer ends AURA without its usual goodbye, so the taskbar and the rest are given back here.
    #[allow(unused_mut)]
    let mut b = app.updater_builder().timeout(Duration::from_secs(600)).on_before_exit(move || system::closing(&closing));
    #[cfg(debug_assertions)]
    if let (Ok(url), Ok(key)) = (std::env::var("AURA_UPDATE_URL"), std::env::var("AURA_UPDATE_KEY")) {
        b = b.endpoints(vec![tauri::Url::parse(&url)?])?.pubkey(key);
    }
    b.build()
}

/// One job at a time. Returns false when another is running.
fn begin(app: &AppHandle, job: impl FnOnce(&AppHandle) + Send + 'static) -> bool {
    let state = app.state::<Updates>();
    if state.busy.swap(true, Ordering::SeqCst) {
        return false;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        job(&app);
        app.state::<Updates>().busy.store(false, Ordering::SeqCst);
    });
    true
}

/// `asked` is false for the daily look, which keeps quiet when it cannot reach GitHub.
/// Returns whether GitHub answered.
fn look(app: &AppHandle, asked: bool) -> bool {
    let before = app.state::<Updates>().now.lock().clone();
    if asked {
        show(app, View { status: "checking", ..Default::default() });
    }
    let found = finder(app).and_then(|u| tauri::async_runtime::block_on(u.check()));
    let next = match &found {
        Ok(Some(u)) => View { status: "available", version: Some(u.version.clone()), notes: u.body.clone(), ..Default::default() },
        Ok(None) => View { status: "current", ..Default::default() },
        Err(e) if !asked => {
            eprintln!("[updates] {e}");
            show(app, before);
            return false;
        }
        Err(_) => View { status: "failed", ..Default::default() },
    };
    let error = match found {
        Ok(u) => {
            *app.state::<Updates>().found.lock() = u;
            None
        }
        Err(e) => Some(plain(e)),
    };
    let reached = error.is_none();
    show(app, View { error, ..next });
    reached
}

fn install(app: &AppHandle) {
    let Some(u) = app.state::<Updates>().found.lock().clone() else { return };
    let at = |status, percent, error| View { status, version: Some(u.version.clone()), notes: u.body.clone(), percent, error };
    show(app, at("downloading", 0, None));
    let mut done = 0u64;
    let got = tauri::async_runtime::block_on(u.download(
        |n, total| {
            done += n as u64;
            show(app, at("downloading", total.map_or(0, |t| (done * 100 / t.max(1)).min(100) as u8), None));
        },
        || {},
    ));
    // `download` has checked the signature by now.
    let result = got.and_then(|bytes| {
        crate::backup::before(app);
        show(app, at("installing", 100, None));
        if system::hands_off(&format!("update to {} ({} bytes)", u.version, bytes.len())) {
            return Ok(());
        }
        u.install(bytes) // Starts the installer and ends AURA. The installer opens it again.
    });
    if let Err(e) = result {
        eprintln!("[updates] {e}");
        show(app, at("available", 0, Some(plain(e))));
    }
}

pub fn start(app: AppHandle) {
    app.manage(Updates { now: Mutex::new(View { status: "idle", ..Default::default() }), ..Default::default() });
    if system::testing() {
        return; // Tests look when they mean to.
    }
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(90));
        let mut last: Option<Instant> = None;
        loop {
            let due = last.is_none_or(|t| t.elapsed() > Duration::from_secs(24 * 3600));
            let state = app.state::<Updates>();
            if due && app.state::<Store>().flag("/general/checkUpdates") && !state.busy.swap(true, Ordering::SeqCst) {
                // Without internet, the next half hour may be better.
                if look(&app, false) {
                    last = Some(Instant::now());
                }
                state.busy.store(false, Ordering::SeqCst);
            }
            std::thread::sleep(Duration::from_secs(1800));
        }
    });
}

#[tauri::command]
pub fn updates_now(state: State<Updates>) -> View {
    state.now.lock().clone()
}

#[tauri::command]
pub fn updates_do(app: AppHandle, action: String) -> Res<()> {
    match action.as_str() {
        "check" => drop(begin(&app, |a| {
            look(a, true);
        })),
        "install" => drop(begin(&app, install)),
        _ => return Err(err("unknown action")),
    }
    Ok(())
}
