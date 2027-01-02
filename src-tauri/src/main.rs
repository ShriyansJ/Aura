#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod audio;
mod backup;
mod blocker;
mod bond;
mod clipboard;
mod companion;
mod backdrop;
mod cursor;
mod discord;
mod dock;
mod files;
mod focus;
mod games;
mod homes;
mod http;
mod leftovers;
mod live_wallpaper;
mod lyrics;
mod media;
mod monitors;
mod mixer;
mod notifications;
mod pictures;
mod power;
mod programs;
mod quick;
mod record;
mod reminders;
mod shelf;
mod speed;
mod spotify;
mod stack;
mod shell;
mod storage;
mod store;
mod surfaces;
mod system;
mod taskbar;
mod tools;
mod updates;
mod video_wallpaper;
mod vision;
mod wallpaper;

use serde_json::Value;
use std::sync::atomic::Ordering;
use store::{err, Res, Store};
use surfaces::{Engine, Job};
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, RunEvent};

/// Tells every surface, and applies whatever the change means outside the pages.
pub fn settings_changed(app: &AppHandle, before: &Value, after: &Value) -> Res<()> {
    app.emit("settings:changed", after).map_err(err)?;
    let changed = |p: &str| before.pointer(p) != after.pointer(p);

    if ["/dock", "/notch", "/companion", "/desktop", "/monitors", "/general/reducedMotion", "/notifications", "/music"].into_iter().any(changed) {
        app.state::<Engine>().request(Job::Reconcile);
    }
    if changed("/wallpaper/engine") {
        let old = before["wallpaper"]["engine"].as_str().unwrap_or("");
        let new = after["wallpaper"]["engine"].as_str().unwrap_or("");
        if new == "aura" || new == "windows" {
            wallpaper::external_stop(old);
        }
        if new == live_wallpaper::ENGINE {
            live_wallpaper::begin(app);
        }
        wallpaper::forget(app);
        if new != "aura" {
            wallpaper::restore(app)?;
        }
    }
    if ["/theme", "/wallpaper", "/monitors"].into_iter().any(changed) {
        wallpaper::apply_async(app);
    }
    if changed("/general/launchAtStartup") {
        system::set_startup(after["general"]["launchAtStartup"] == true)?;
    }
    if ["/general/autoHideTaskbar", "/general/hideTaskbar", "/dock/enabled"].into_iter().any(changed) {
        taskbar::sync(app)?;
    }
    if changed("/cursor") {
        cursor::sync(app)?;
    }
    if changed("/notifications") {
        app.state::<notifications::Notifier>().wake();
    }
    if ["/hotkeys", "/clipboard"].into_iter().any(changed) {
        shell::sync();
    }
    if changed("/performance/power") {
        power::sync(app);
    }
    if changed("/blocking") {
        app.state::<blocker::Blocker>().wake();
    }
    if changed("/files") {
        app.state::<files::Files>().sync();
    }
    if changed("/discord") {
        app.state::<discord::Discord>().wake();
    }
    if changed("/spotify") {
        app.state::<spotify::Spotify>().inner().settle(app);
    }
    if changed("/performance/pauseWhenCovered") {
        video_wallpaper::pace(app);
    }
    if changed("/music") {
        app.state::<media::Media>().refresh();
    }
    Ok(())
}

/// The settings window exists only while open, so it costs nothing in the background.
pub fn open_settings(app: &AppHandle, page: Option<&str>) -> Res<()> {
    let boot = serde_json::json!({ "surface": "settings", "page": page });
    if tools::window(app, "settings", "AURA Settings", (1200.0, 780.0), (820.0, 560.0), boot)?.is_none() {
        if let Some(p) = page {
            app.emit_to("settings", "settings:page", p).map_err(err)?;
        }
    }
    Ok(())
}

#[tauri::command(async)]
fn settings_open(app: AppHandle, page: Option<String>) -> Res<()> {
    open_settings(&app, page.as_deref())
}

#[tauri::command(async)]
fn windows_restore(app: AppHandle) -> Res<()> {
    let store = app.state::<Store>();
    let before = store.settings();
    let after = store.patch(&serde_json::json!({
        "general": {"launchAtStartup": false, "autoHideTaskbar": false, "hideTaskbar": false}, "wallpaper": {"engine": "windows"},
        "performance": {"power": "off"}, "blocking": {"enabled": false}
    }))?;
    settings_changed(&app, &before, &after)?;
    system::restore_all(&app)
}

/// The tray icon goes with the taskbar when that is hidden, so settings can close AURA too.
#[tauri::command]
fn app_quit(app: AppHandle) {
    app.exit(0);
}

#[tauri::command]
fn app_info() -> Value {
    serde_json::json!({ "version": env!("CARGO_PKG_VERSION"), "debug": cfg!(debug_assertions) })
}

fn tray(app: &AppHandle) -> tauri::Result<()> {
    let item = |id: &str, text: &str| MenuItem::with_id(app, id, text, true, None::<&str>);
    let show = CheckMenuItem::with_id(app, "show", "Show desktop elements", true, true, None::<&str>)?;
    let tools = Submenu::with_id(app, "tools", "Tools", true)?;
    for t in &tools::TOOLS {
        tools.append(&item(&format!("tool:{}", t.id), t.title)?)?;
    }
    let menu = Menu::with_items(
        app,
        &[
            &tools,
            &item("settings", "Settings")?,
            &item("edit", "Edit desktop")?,
            &show,
            &PredefinedMenuItem::separator(app)?,
            &item("quit", "Quit AURA")?,
        ],
    )?;
    let mut b = TrayIconBuilder::with_id("aura").tooltip("AURA").menu(&menu).show_menu_on_left_click(false);
    if let Some(i) = app.default_window_icon() {
        b = b.icon(i.clone());
    }
    b.on_menu_event(move |app, e| {
        let app = app.clone();
        let show = show.clone();
        let id = e.id().as_ref().to_string();
        // Creating a window inside an event handler deadlocks on Windows.
        std::thread::spawn(move || {
            let r = match id.as_str() {
                "settings" => open_settings(&app, None),
                "edit" => surfaces::set_editing(&app, true),
                "show" => {
                    surfaces::HIDDEN.store(!show.is_checked().unwrap_or(true), Ordering::Relaxed);
                    app.state::<Engine>().request(Job::Reconcile);
                    taskbar::sync(&app)
                }
                "quit" => {
                    app.exit(0);
                    Ok(())
                }
                id => id.strip_prefix("tool:").map_or(Ok(()), |t| tools::open(&app, t, None)),
            };
            if let Err(e) = r {
                eprintln!("[tray] {e}");
            }
        });
    })
    .on_tray_icon_event(|t, e| {
        if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
            let app = t.app_handle().clone();
            std::thread::spawn(move || open_settings(&app, None));
        }
    })
    .build(app)?;
    Ok(())
}

fn main() {
    if taskbar::guarding() || video_wallpaper::playing() {
        return;
    }
    let arg = |a: &str| std::env::args().any(|x| x == a);
    let restoring = arg("--restore-system");
    let mut builder = tauri::Builder::default();
    if !restoring {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _| {
            let app = app.clone();
            if args.iter().any(|a| a == "--quit") {
                app.exit(0);
                return;
            }
            std::thread::spawn(move || open_settings(&app, None));
        }));
    }
    let app = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            store::settings_get,
            store::settings_patch,
            store::settings_reset,
            store::records_list,
            store::record_put,
            store::records_put,
            store::record_delete,
            store::canvas_list,
            store::canvas_get,
            store::canvas_put,
            store::canvas_delete,
            store::log_range,
            store::log_add,
            store::log_remove,
            store::config_export,
            store::config_import,
            monitors::monitors_list,
            surfaces::surface_region,
            surfaces::surface_passthrough,
            surfaces::surfaces_reconcile,
            surfaces::desktop_edit,
            surfaces::desktop_editing,
            shell::shell_state,
            shell::idle_seconds,
            wallpaper::wallpaper_current,
            wallpaper::wallpaper_library,
            wallpaper::wallpaper_thumb,
            wallpaper::wallpaper_import,
            wallpaper::wallpaper_remove,
            wallpaper::wallpaper_favourite,
            wallpaper::photos_import,
            live_wallpaper::live_wallpaper_open,
            wallpaper::external_engines,
            wallpaper::external_list,
            wallpaper::external_thumb,
            wallpaper::external_apply,
            dock::dock_running,
            dock::dock_launch,
            dock::dock_launch_running,
            dock::dock_pin,
            dock::window_activate,
            dock::window_close,
            dock::apps_list,
            dock::icon_for,
            media::media_now,
            media::media_control,
            audio::media_volume,
            audio::media_volume_set,
            lyrics::lyrics_get,
            notifications::notify_access,
            notifications::notify_list,
            notifications::notify_apps,
            notifications::notify_app_set,
            notifications::notify_read,
            notifications::notify_remove,
            notifications::notify_open,
            notifications::notify_test,
            notifications::notify_settings,
            discord::discord_now,
            discord::discord_do,
            spotify::spotify_now,
            spotify::spotify_do,
            spotify::spotify_playlists,
            spotify::spotify_queue,
            spotify::spotify_play,
            updates::updates_now,
            updates::updates_do,
            video_wallpaper::video_state,
            focus::focus_get,
            focus::focus_start,
            focus::focus_toggle,
            focus::focus_reset,
            companion::companion_spot,
            companion::companion_move,
            companion::dock_rest,
            companion::meal_open,
            companion::meal_close,
            companion::meal_scene,
            system::system_stats,
            tools::tool_open,
            tools::hotkeys_taken,
            clipboard::clip_list,
            clipboard::clip_copy,
            clipboard::clip_pin,
            clipboard::clip_delete,
            clipboard::clip_clear,
            clipboard::clip_pretend,
            files::files_find,
            files::files_state,
            files::files_forget,
            files::files_do,
            files::files_preview,
            files::files_icon,
            pictures::picture_import,
            pictures::picture_add,
            pictures::picture_fetch,
            pictures::picture_find,
            pictures::picture_export,
            pictures::picture_copy,
            pictures::board_export,
            pictures::link_open,
            reminders::reminders_due,
            reminders::reminder_done,
            vision::image_process,
            vision::image_stop,
            vision::image_models,
            vision::image_model_get,
            mixer::mixer_get,
            mixer::mixer_set,
            mixer::mixer_device,
            quick::quick_get,
            quick::quick_radio,
            quick::windows_page,
            quick::brightness_get,
            quick::brightness_set,
            storage::storage_drives,
            storage::storage_scan,
            storage::storage_forget,
            storage::storage_folder,
            storage::storage_overview,
            storage::storage_reveal,
            storage::cleanup_look,
            storage::cleanup_run,
            programs::programs_list,
            programs::program_size,
            programs::program_open,
            programs::program_folder,
            programs::program_uninstall,
            leftovers::leftovers_list,
            leftovers::leftovers_reveal,
            leftovers::leftovers_bin,
            record::record_state,
            record::record_folder,
            record::record_start,
            record::record_stop,
            record::record_list,
            blocker::block_state,
            shelf::shelf_list,
            shelf::shelf_add,
            shelf::shelf_do,
            shelf::shelf_picture,
            shelf::shelf_drag,
            shelf::link_title,
            stack::stack_list,
            stack::stack_open,
            stack::stack_picture,
            stack::stack_drag,
            system::held_back,
            backup::backup_state,
            backup::backup_now,
            backup::backup_open,
            backup::backup_restore,
            bond::bond_days,
            speed::speed_measure,
            speed::speed_machine,
            dock::app_open,
            games::games_list,
            games::game_cover,
            games::game_play,
            games::game_set,
            games::game_add,
            games::game_remove,
            settings_open,
            windows_restore,
            app_info,
            app_quit,
        ])
        .setup(move |app| {
            // A running copy has already been told to quit by the single-instance check. There was none.
            if std::env::args().any(|a| a == "--quit") {
                std::process::exit(0);
            }
            let h = app.handle().clone();
            let dir = h.path().app_local_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            app.manage(Store::open(&dir.join("aura.db"))?);
            app.manage(wallpaper::Wallpapers::default());
            app.manage(video_wallpaper::Videos::default());
            let store = app.state::<Store>();
            store.adopt_monitor(&monitors::all().iter().map(|m| m.key.as_str()).collect::<Vec<_>>())?;
            if restoring {
                let result = system::restore_all(&h);
                if let Err(e) = &result {
                    eprintln!("[restore] {e}");
                }
                std::process::exit(result.is_err() as i32);
            }
            dock::seed(&store)?;
            dock::mend(&store)?;
            app.manage(media::Media::start(h.clone()));
            app.manage(focus::Focus::start(h.clone()));
            app.manage(reminders::Reminders::start(h.clone()));
            app.manage(storage::Storage::default());
            app.manage(record::Recorder::default());
            app.manage(blocker::Blocker::start(h.clone()));
            app.manage(Engine::start(h.clone()));
            app.manage(notifications::Notifier::start(h.clone()));
            app.manage(discord::Discord::start(h.clone()));
            app.state::<notifications::Notifier>().wake();
            app.state::<discord::Discord>().wake();
            app.manage(spotify::Spotify::default());
            app.state::<spotify::Spotify>().inner().settle(&h);
            updates::start(h.clone());
            backup::start(h.clone());
            bond::start(h.clone());
            app.manage(files::Files::start(h.clone()));
            app.state::<files::Files>().sync();
            clipboard::start(h.clone());
            let t = h.clone();
            std::thread::spawn(move || {
                // Housekeeping can wait until everything has started.
                std::thread::sleep(std::time::Duration::from_secs(40));
                if let Err(e) = pictures::tidy(&t).and_then(|_| files::tidy(&t)) {
                    eprintln!("[tidy] {e}");
                }
            });
            shell::start(h.clone());
            power::sync(&h);
            if let Err(e) = taskbar::sync(&h) {
                eprintln!("[taskbar] {e}");
            }
            if let Err(e) = cursor::sync(&h) {
                eprintln!("[cursor] {e}");
            }
            wallpaper::apply_async(&h);
            live_wallpaper::start(h.clone());
            app.state::<Engine>().request(Job::Reconcile);
            tray(&h)?;
            let quiet = std::env::args().any(|a| a == "--autostart");
            if !quiet && (!store.flag("/general/onboarded") || std::env::args().any(|a| a == "--settings")) {
                std::thread::spawn(move || open_settings(&h, None));
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("AURA could not start");

    app.run(|app, e| {
        if let RunEvent::Exit = e {
            system::closing(app);
        }
        // Closing settings, or losing every surface when a display is unplugged, must not quit.
        if let RunEvent::ExitRequested { api, code: None, .. } = e {
            api.prevent_exit();
        }
    });
}
