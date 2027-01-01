//! What is playing, from the Windows media session every player already publishes to (Spotify, browsers,
//! Apple Music and so on). No sign-in is needed. Updates arrive as events.

use crate::monitors::hash;
use crate::store::{err, Res, Store};
use parking_lot::Mutex;
use serde::Serialize;
use std::sync::mpsc::{channel, Sender};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};
use windows::Foundation::TypedEventHandler;
use windows::Media::Control::{
    GlobalSystemMediaTransportControlsSession as Session, GlobalSystemMediaTransportControlsSessionManager as Sessions,
    GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
};
use windows::Media::MediaPlaybackAutoRepeatMode as Repeat;
use windows::Storage::Streams::DataReader;

#[derive(Serialize, Clone, PartialEq, Debug)]
pub struct Track {
    pub source: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub art: Option<String>,
    pub playing: bool,
    pub position_ms: i64,
    pub duration_ms: i64,
    /// Unix time in ms when `position_ms` was measured. Pages extrapolate from it instead of polling.
    pub measured: i64,
    pub shuffle: Option<bool>,
    /// `none`, `track` or `list`; null when the player does not say.
    pub repeat: Option<&'static str>,
    pub can_next: bool,
    pub can_previous: bool,
    pub can_seek: bool,
    pub can_shuffle: bool,
    pub can_repeat: bool,
}

pub struct Media {
    tx: Mutex<Sender<()>>,
    now: Mutex<Option<Track>>,
    session: Mutex<Option<Session>>,
}

impl Media {
    pub fn start(app: AppHandle) -> Self {
        let (tx, rx) = channel::<()>();
        let poke = tx.clone();
        std::thread::spawn(move || {
            unsafe {
                let _ = windows::Win32::System::Com::CoInitializeEx(None, windows::Win32::System::Com::COINIT_MULTITHREADED);
            }
            // The media service can be late at sign-in.
            let manager = loop {
                match Sessions::RequestAsync().and_then(|o| o.join()) {
                    Ok(m) => break m,
                    Err(e) => {
                        eprintln!("[media] {e}");
                        std::thread::sleep(Duration::from_secs(15));
                    }
                }
            };
            let p = poke.clone();
            let _ = manager.SessionsChanged(&TypedEventHandler::new(move |_, _| {
                let _ = p.send(());
                Ok(())
            }));
            let mut watched: Vec<(Session, [i64; 3])> = vec![];
            let _ = poke.send(());
            while rx.recv().is_ok() {
                std::thread::sleep(Duration::from_millis(60));
                while rx.try_recv().is_ok() {}
                let mut live: Vec<Session> = manager.GetSessions().map(|v| v.into_iter().collect()).unwrap_or_default();
                live.retain(ours);
                for (s, t) in std::mem::take(&mut watched) {
                    let _ = s.RemoveMediaPropertiesChanged(t[0]);
                    let _ = s.RemovePlaybackInfoChanged(t[1]);
                    let _ = s.RemoveTimelinePropertiesChanged(t[2]);
                }
                for s in &live {
                    let (a, b, c) = (poke.clone(), poke.clone(), poke.clone());
                    let t = [
                        s.MediaPropertiesChanged(&TypedEventHandler::new(move |_, _| { let _ = a.send(()); Ok(()) })),
                        s.PlaybackInfoChanged(&TypedEventHandler::new(move |_, _| { let _ = b.send(()); Ok(()) })),
                        s.TimelinePropertiesChanged(&TypedEventHandler::new(move |_, _| { let _ = c.send(()); Ok(()) })),
                    ];
                    watched.push((s.clone(), t.map(|r| r.unwrap_or(0))));
                }
                let chosen = choose(&app, &live, manager.GetCurrentSession().ok().filter(ours));
                let next = chosen.as_ref().and_then(|s| read(&app, s).ok()).filter(|t| !t.title.is_empty());
                let state = app.state::<Media>();
                *state.session.lock() = chosen;
                let mut cur = state.now.lock();
                if *cur != next {
                    *cur = next.clone();
                    drop(cur);
                    let _ = app.emit("media:changed", next);
                }
            }
        });
        Self { tx: Mutex::new(tx), now: Mutex::new(None), session: Mutex::new(None) }
    }

    /// The app id of the player being followed.
    pub fn source(&self) -> Option<String> {
        self.now.lock().as_ref().map(|t| t.source.clone())
    }

    pub fn refresh(&self) {
        let _ = self.tx.lock().send(());
    }
}

fn app_id(s: &Session) -> String {
    s.SourceAppUserModelId().map(|h| h.to_string()).unwrap_or_default()
}

/// Tests follow only their own player, so they never see, control or look up what someone is really listening to.
fn ours(_s: &Session) -> bool {
    #[cfg(debug_assertions)]
    if let Ok(only) = std::env::var("AURA_MEDIA_ONLY") {
        return app_id(_s).to_lowercase().contains(&only);
    }
    true
}

fn playing(s: &Session) -> bool {
    s.GetPlaybackInfo().and_then(|p| p.PlaybackStatus()).is_ok_and(|s| s == Status::Playing)
}

/// Whatever is playing wins, Spotify first. Otherwise the session Windows considers current.
fn choose(app: &AppHandle, live: &[Session], current: Option<Session>) -> Option<Session> {
    let spotify = |s: &&Session| app_id(s).to_lowercase().contains("spotify");
    if app.state::<Store>().get("/music/source") == "spotify" {
        return live.iter().find(spotify).cloned();
    }
    live.iter()
        .filter(spotify)
        .chain(current.iter())
        .chain(live.iter())
        .find(|s| playing(s))
        .cloned()
        .or(current)
        .or_else(|| live.first().cloned())
}

fn read(app: &AppHandle, s: &Session) -> windows::core::Result<Track> {
    let p = s.TryGetMediaPropertiesAsync()?.join()?;
    let info = s.GetPlaybackInfo()?;
    let c = info.Controls()?;
    let t = s.GetTimelineProperties()?;
    let ms = |t: windows::Foundation::TimeSpan| t.Duration / 10_000;
    // Windows time counts 100ns ticks from 1601.
    let measured = t.LastUpdatedTime()?.UniversalTime / 10_000 - 11_644_473_600_000;
    let (title, artist) = (p.Title()?.to_string(), p.Artist()?.to_string());
    let source = app_id(s);
    Ok(Track {
        art: art(app, &p),
        album: p.AlbumTitle()?.to_string(),
        title,
        artist,
        source,
        playing: info.PlaybackStatus()? == Status::Playing,
        position_ms: ms(t.Position()?),
        duration_ms: ms(t.EndTime()?) - ms(t.StartTime()?),
        measured: measured.max(0),
        shuffle: info.IsShuffleActive().and_then(|r| r.Value()).ok(),
        repeat: info.AutoRepeatMode().and_then(|r| r.Value()).ok().map(|m| match m {
            Repeat::Track => "track",
            Repeat::List => "list",
            _ => "none",
        }),
        can_next: c.IsNextEnabled()?,
        can_previous: c.IsPreviousEnabled()?,
        can_seek: c.IsPlaybackPositionEnabled()?,
        can_shuffle: c.IsShuffleEnabled()?,
        can_repeat: c.IsRepeatEnabled()?,
    })
}

fn art(
    app: &AppHandle,
    p: &windows::Media::Control::GlobalSystemMediaTransportControlsSessionMediaProperties,
) -> Option<String> {
    let stream = p.Thumbnail().ok()?.OpenReadAsync().ok()?.join().ok()?;
    let size = stream.Size().ok()? as u32;
    if size == 0 || size > 20_000_000 {
        return None;
    }
    let reader = DataReader::CreateDataReader(&stream).ok()?;
    reader.LoadAsync(size).ok()?.join().ok()?;
    let mut bytes = vec![0u8; size as usize];
    reader.ReadBytes(&mut bytes).ok()?;
    let dir = app.path().app_local_data_dir().ok()?.join("art");
    std::fs::create_dir_all(&dir).ok()?;
    // Named by content: players often send the previous cover briefly after a track change.
    let sum = bytes.iter().fold(0xcbf29ce484222325u64, |h, b| (h ^ *b as u64).wrapping_mul(0x100000001b3));
    let file = dir.join(format!("{}.img", hash(&sum.to_string())));
    if !file.exists() {
        let mut old: Vec<_> = std::fs::read_dir(&dir).ok()?.flatten().map(|e| e.path()).collect();
        if old.len() > 40 {
            old.sort_by_key(|p| std::fs::metadata(p).and_then(|m| m.modified()).ok());
            old.iter().take(20).for_each(|p| drop(std::fs::remove_file(p)));
        }
        std::fs::write(&file, &bytes).ok()?;
    }
    Some(file.to_string_lossy().into())
}

#[tauri::command]
pub fn media_now(m: State<Media>) -> Option<Track> {
    m.now.lock().clone()
}

#[tauri::command(async)]
pub fn media_control(m: State<Media>, action: String, value: Option<f64>) -> Res<()> {
    let s = m.session.lock().clone().ok_or("Nothing is playing.")?;
    let info = s.GetPlaybackInfo().map_err(err)?;
    let op = match action.as_str() {
        "toggle" => s.TryTogglePlayPauseAsync(),
        "next" => s.TrySkipNextAsync(),
        "previous" => s.TrySkipPreviousAsync(),
        "seek" => s.TryChangePlaybackPositionAsync((value.unwrap_or(0.0).max(0.0) * 10_000.0) as i64),
        "shuffle" => {
            let on = info.IsShuffleActive().and_then(|r| r.Value()).unwrap_or(false);
            s.TryChangeShuffleActiveAsync(!on)
        }
        "repeat" => {
            let next = match info.AutoRepeatMode().and_then(|r| r.Value()).unwrap_or(Repeat::None) {
                Repeat::None => Repeat::List,
                Repeat::List => Repeat::Track,
                _ => Repeat::None,
            };
            s.TryChangeAutoRepeatModeAsync(next)
        }
        _ => return Err("unknown action".into()),
    };
    let ok = op.and_then(|o| o.join()).map_err(err)?;
    m.refresh();
    if ok { Ok(()) } else { Err("The player did not accept that.".into()) }
}
