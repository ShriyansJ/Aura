//! The person's own playlists and queue, from Spotify's web service.
//!
//! Needs Spotify Premium and an application the person makes once at developer.spotify.com. Sign-in happens in their
//! browser (authorization code with PKCE), so AURA never sees a password and needs no client secret. Playing, pausing
//! and skipping do not come through here: those work with the Spotify app through Windows, without signing in.

use crate::discord::{base64url, pkce};
use crate::http;
use crate::store::{err, Res, Store};
use crate::system;
use parking_lot::Mutex;
use serde::Serialize;
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};

/// Entered as the redirect of the person's Spotify application.
const PORT: u16 = 8917;
const SCOPES: &str = "playlist-read-private playlist-read-collaborative user-read-playback-state user-modify-playback-state";
const KEY: &str = "spotify";

#[derive(Serialize, Clone, Default, PartialEq, Debug)]
pub struct View {
    /// off, needs-id, sign-in, waiting or ready
    status: &'static str,
    error: Option<String>,
    name: Option<String>,
}

#[derive(Default)]
pub struct Spotify {
    now: Mutex<View>,
    /// The short-lived key, and when it stops working. Only ever in memory.
    access: Mutex<Option<(String, Instant)>>,
    /// Counts sign-ins, so a newer one or a cancel ends the one that is waiting.
    turn: AtomicU64,
    /// Each lasting key may be used once, so two exchanges must never overlap.
    trading: Mutex<()>,
}

#[derive(Debug)]
enum Fail {
    /// The sign-in no longer works.
    Out,
    /// Nothing is ready to play on.
    Idle,
    Other(String),
}
impl From<String> for Fail {
    fn from(s: String) -> Self {
        Fail::Other(s)
    }
}

fn host(real: &str) -> String {
    #[cfg(debug_assertions)]
    if let Ok(p) = std::env::var("AURA_SPOTIFY_URL") {
        return p;
    }
    real.into()
}

fn client_id(store: &Store) -> Result<String, &'static str> {
    if !store.flag("/spotify/enabled") {
        return Err("off");
    }
    let id = store.get("/spotify/clientId").as_str().unwrap_or("").trim().to_string();
    if id.len() == 32 && id.bytes().all(|b| b.is_ascii_alphanumeric()) { Ok(id) } else { Err("needs-id") }
}

/// The lasting key, if it belongs to the application in settings.
fn refresh_key(store: &Store, client: &str) -> Option<String> {
    let v = store.secret(KEY)?;
    (v["client"] == client).then(|| v["refresh"].as_str().map(String::from))?
}

impl Spotify {
    fn show(&self, app: &AppHandle, v: View) {
        let mut now = self.now.lock();
        if *now != v {
            *now = v.clone();
            drop(now);
            let _ = app.emit("spotify:changed", v);
        }
    }

    /// Works out where things stand after a change of settings.
    pub fn settle(&self, app: &AppHandle) {
        self.turn.fetch_add(1, Ordering::SeqCst);
        *self.access.lock() = None;
        let store = app.state::<Store>();
        let (status, name) = match client_id(&store) {
            Err(s) => (s, None),
            Ok(id) if refresh_key(&store, &id).is_none() => ("sign-in", None),
            Ok(_) => ("ready", store.secret(KEY).and_then(|v| v["name"].as_str().map(String::from))),
        };
        self.show(app, View { status, name, error: None });
    }

    fn signed_out(&self, app: &AppHandle, why: Option<String>) {
        *self.access.lock() = None;
        let _ = app.state::<Store>().secret_keep(KEY, None);
        self.show(app, View { status: "sign-in", error: why, name: None });
    }

    /// Exchanges a sign-in or the lasting key for a short-lived one, and keeps whatever replaces the lasting key.
    fn trade(&self, store: &Store, client: &str, fields: &[(&str, &str)]) -> Result<String, Fail> {
        let mut all = vec![("client_id", client)];
        all.extend_from_slice(fields);
        let url = format!("{}/api/token", host("https://accounts.spotify.com"));
        let (code, text) = http::post_form(&url, &all).map_err(|_| "Could not reach Spotify.".to_string())?;
        let v: Value = serde_json::from_str(&text).unwrap_or_default();
        let Some(access) = v["access_token"].as_str() else {
            if v["error"] == "invalid_grant" {
                return Err(Fail::Out);
            }
            let why = v["error_description"].as_str().or(v["error"].as_str()).map_or(format!("error {code}"), String::from);
            return Err(Fail::Other(format!("Spotify did not complete the sign-in ({why}).")));
        };
        if let Some(r) = v["refresh_token"].as_str() {
            let name = store.secret(KEY).map(|v| v["name"].clone()).unwrap_or_default();
            store.secret_keep(KEY, Some(&json!({"client": client, "refresh": r, "name": name})))?;
        }
        let lasts = Duration::from_secs(v["expires_in"].as_u64().unwrap_or(3600).saturating_sub(60));
        *self.access.lock() = Some((access.into(), Instant::now() + lasts));
        Ok(access.into())
    }

    /// A working key. `refused` is one Spotify has just turned down.
    fn key(&self, store: &Store, refused: Option<&str>) -> Result<String, Fail> {
        let _one = self.trading.lock();
        if let Some((k, until)) = self.access.lock().clone() {
            if until > Instant::now() && refused != Some(&k) {
                return Ok(k);
            }
        }
        let client = client_id(store).map_err(|_| Fail::Out)?;
        let refresh = refresh_key(store, &client).ok_or(Fail::Out)?;
        self.trade(store, &client, &[("grant_type", "refresh_token"), ("refresh_token", &refresh)])
    }

    fn ask(&self, store: &Store, method: &str, path: &str, body: Option<&Value>) -> Result<Value, Fail> {
        let url = format!("{}/v1/me{path}", host("https://api.spotify.com"));
        let body = body.map(Value::to_string);
        let mut refused: Option<String> = None;
        loop {
            let key = self.key(store, refused.as_deref())?;
            let r = http::send(method, &url, &key, body.as_deref()).map_err(|_| "Could not reach Spotify.".to_string())?;
            let v: Value = serde_json::from_str(&r.text).unwrap_or_default();
            let (why, reason) = (v["error"]["message"].as_str().unwrap_or(""), v["error"]["reason"].as_str().unwrap_or(""));
            return match r.code {
                200..=299 => Ok(v),
                401 if refused.is_none() => {
                    refused = Some(key);
                    continue;
                }
                401 => Err(Fail::Out),
                403 if reason == "PREMIUM_REQUIRED" || why.to_lowercase().contains("premium") => Err(Fail::Other("Spotify only allows this with Premium.".into())),
                403 => Err(Fail::Other(format!("Spotify refused. The account has to be listed under User Management in your Spotify application.{}", if why.is_empty() { String::new() } else { format!(" ({why})") }))),
                404 if reason == "NO_ACTIVE_DEVICE" || path.starts_with("/player") => Err(Fail::Idle),
                429 => Err(Fail::Other(format!("Spotify asked AURA to slow down. Try again in {}.", match r.wait { Some(s) if s > 90 => format!("{} minutes", s.div_ceil(60)), Some(s) => format!("{s} seconds"), None => "a minute".into() }))),
                c => Err(Fail::Other(format!("Spotify answered with an error ({c}). {why}").trim().into())),
            };
        }
    }

    /// Runs `f`, turning a dead sign-in into the sign-in state.
    fn run<T>(&self, app: &AppHandle, f: impl FnOnce(&Store) -> Result<T, Fail>) -> Res<T> {
        f(&app.state::<Store>()).map_err(|e| match e {
            Fail::Out => {
                let why = "Spotify needs you to sign in again.".to_string();
                if client_id(&app.state::<Store>()).is_ok() {
                    self.signed_out(app, Some(why.clone()));
                }
                why
            }
            Fail::Idle => "Spotify is not open anywhere. Open it and try again.".into(),
            Fail::Other(s) => s,
        })
    }
}

// Signing in ------------------------------------------------------------------------------------------------------

const DONE: &str = "AURA is connected to Spotify. You can close this page.";

fn page(stream: &mut std::net::TcpStream, code: &str, text: &str) {
    let body = format!("<!doctype html><meta charset=utf-8><title>AURA</title><body style=\"background:#14121f;color:#eee;font:20px system-ui;display:grid;place-items:center;height:90vh\"><p>{text}</p>");
    let _ = write!(stream, "HTTP/1.1 {code}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
}

/// The answer in the first line of the browser's request: a code, a refusal, or nothing of ours.
fn answer(request: &str, state: &str) -> Option<Result<String, String>> {
    let path = request.strip_prefix("GET ")?.split(' ').next()?;
    let query = path.strip_prefix("/callback?")?;
    let get = |k: &str| query.split('&').find_map(|p| p.strip_prefix(k)?.strip_prefix('='));
    // Anything else on this PC could call this address, but only the real answer knows the state.
    if get("state") != Some(state) {
        return None;
    }
    match get("code") {
        Some(c) => Some(Ok(c.into())),
        None => Some(Err(if get("error") == Some("access_denied") { "You did not approve it in Spotify.".into() } else { "Spotify did not complete the sign-in.".into() })),
    }
}

/// Opens Spotify's own page in the browser and waits for it to come back. `None` when it was cancelled.
fn approve(app: &AppHandle, client: &str, turn: u64) -> Result<Option<()>, Fail> {
    let s = app.state::<Spotify>();
    // Spotify accepts any port for this address, so another is used when this one is taken.
    let door = TcpListener::bind(("127.0.0.1", PORT)).or_else(|_| TcpListener::bind(("127.0.0.1", 0))).map_err(err)?;
    door.set_nonblocking(true).map_err(err)?;
    let redirect = format!("http://127.0.0.1:{}/callback", door.local_addr().map_err(err)?.port());
    let (verifier, challenge) = pkce()?;
    let state = base64url(pkce()?.0.as_bytes());
    let url = format!(
        "{}/authorize?response_type=code&client_id={client}&scope={}&redirect_uri={}&state={state}&code_challenge_method=S256&code_challenge={challenge}",
        host("https://accounts.spotify.com"),
        http::encode(SCOPES),
        http::encode(&redirect)
    );
    if !system::hands_off(&format!("open {url}")) {
        crate::dock::open_uri(&url)?;
    }
    let until = Instant::now() + Duration::from_secs(300);
    let code = loop {
        if s.turn.load(Ordering::SeqCst) != turn {
            return Ok(None);
        }
        if Instant::now() > until {
            return Err(Fail::Other("Nothing came back from Spotify. Try again.".into()));
        }
        let Ok((mut c, _)) = door.accept() else {
            std::thread::sleep(Duration::from_millis(150));
            continue;
        };
        let _ = (c.set_nonblocking(false), c.set_read_timeout(Some(Duration::from_secs(2))));
        let mut buf = [0u8; 8192];
        let n = c.read(&mut buf).unwrap_or(0);
        match answer(&String::from_utf8_lossy(&buf[..n]), &state) {
            None => page(&mut c, "404 Not Found", "There is nothing here."),
            Some(Err(e)) => {
                page(&mut c, "200 OK", &e);
                return Err(Fail::Other(e));
            }
            Some(Ok(code)) => {
                page(&mut c, "200 OK", DONE);
                break code;
            }
        }
    };
    let store = app.state::<Store>();
    store.secret_keep(KEY, None)?; // The last account's name must not carry over.
    s.trade(&store, client, &[("grant_type", "authorization_code"), ("code", &code), ("redirect_uri", &redirect), ("code_verifier", &verifier)])?;
    let me = s.ask(&store, "GET", "", None)?;
    if let Some(mut v) = store.secret(KEY) {
        v["name"] = me["display_name"].clone();
        store.secret_keep(KEY, Some(&v))?;
    }
    Ok(Some(()))
}

#[tauri::command]
pub fn spotify_now(state: State<Spotify>) -> View {
    state.now.lock().clone()
}

#[tauri::command(async)]
pub fn spotify_do(app: AppHandle, action: String) -> Res<()> {
    let s = app.state::<Spotify>();
    match action.as_str() {
        "sign-in" => {
            let client = client_id(&app.state::<Store>()).map_err(|_| "Add your Spotify application first.")?;
            let turn = s.turn.fetch_add(1, Ordering::SeqCst) + 1;
            s.show(&app, View { status: "waiting", ..Default::default() });
            let app = app.clone();
            std::thread::spawn(move || {
                let s = app.state::<Spotify>();
                match approve(&app, &client, turn) {
                    Ok(None) => {}
                    Ok(Some(())) => s.settle(&app),
                    Err(e) => s.signed_out(&app, Some(match e {
                        Fail::Other(e) => e,
                        _ => "Spotify did not accept the sign-in. Try again.".into(),
                    })),
                }
            });
        }
        "cancel" => s.settle(&app),
        "sign-out" => {
            s.turn.fetch_add(1, Ordering::SeqCst);
            s.signed_out(&app, None);
        }
        _ => return Err("unknown action".into()),
    }
    Ok(())
}

// Playlists and the queue -----------------------------------------------------------------------------------------

#[derive(Serialize, PartialEq, Debug)]
pub struct Playlist {
    uri: String,
    name: String,
    owner: String,
    total: u64,
    art: Option<String>,
}
#[derive(Serialize, PartialEq, Debug)]
pub struct Song {
    uri: String,
    title: String,
    by: String,
    art: Option<String>,
    ms: u64,
}
#[derive(Serialize)]
pub struct Queue {
    now: Option<Song>,
    next: Vec<Song>,
}

/// The smallest picture that is still sharp in a list. Sizes are missing on pictures people uploaded.
fn art(images: &Value) -> Option<String> {
    let all = images.as_array()?;
    let fit = all.iter().filter(|i| i["width"].as_u64().is_some_and(|w| w >= 120)).min_by_key(|i| i["width"].as_u64());
    fit.or(all.first())?["url"].as_str().map(String::from)
}

fn playlist(v: &Value) -> Option<Playlist> {
    Some(Playlist {
        uri: v["uri"].as_str()?.into(),
        name: v["name"].as_str().filter(|n| !n.is_empty()).unwrap_or("Untitled").into(),
        owner: v["owner"]["display_name"].as_str().unwrap_or("").into(),
        // Named `tracks` until 2026.
        total: v["items"]["total"].as_u64().or(v["tracks"]["total"].as_u64()).unwrap_or(0),
        art: art(&v["images"]),
    })
}

/// A song, or an episode of a podcast.
fn song(v: &Value) -> Option<Song> {
    let names: Vec<_> = v["artists"].as_array().into_iter().flatten().filter_map(|a| a["name"].as_str()).collect();
    Some(Song {
        uri: v["uri"].as_str()?.into(),
        title: v["name"].as_str()?.into(),
        by: if names.is_empty() { v["show"]["name"].as_str().unwrap_or("").into() } else { names.join(", ") },
        art: art(&v["album"]["images"]).or_else(|| art(&v["images"])),
        ms: v["duration_ms"].as_u64().unwrap_or(0),
    })
}

#[tauri::command(async)]
pub fn spotify_playlists(app: AppHandle) -> Res<Vec<Playlist>> {
    let s = app.state::<Spotify>();
    s.run(&app, |store| {
        let mut out = vec![];
        for page in 0..6 {
            let v = s.ask(store, "GET", &format!("/playlists?limit=50&offset={}", page * 50), None)?;
            out.extend(v["items"].as_array().into_iter().flatten().filter_map(playlist));
            if v["next"].is_null() {
                break;
            }
        }
        Ok(out)
    })
}

#[tauri::command(async)]
pub fn spotify_queue(app: AppHandle) -> Res<Queue> {
    let s = app.state::<Spotify>();
    s.run(&app, |store| match s.ask(store, "GET", "/player/queue", None) {
        Ok(v) => Ok(Queue { now: song(&v["currently_playing"]), next: v["queue"].as_array().into_iter().flatten().filter_map(song).collect() }),
        Err(Fail::Idle) => Ok(Queue { now: None, next: vec![] }),
        Err(e) => Err(e),
    })
}

/// A device that can be told to play: this PC if it is there, otherwise another computer.
fn pick(devices: &Value, pc: &str) -> Option<String> {
    let all: Vec<_> = devices["devices"].as_array()?.iter().filter(|d| d["is_restricted"] != true && d["id"].is_string()).collect();
    let here = all.iter().find(|d| d["name"].as_str().is_some_and(|n| n.eq_ignore_ascii_case(pc)));
    here.or_else(|| all.iter().find(|d| d["type"] == "Computer"))?["id"].as_str().map(String::from)
}

#[tauri::command(async)]
pub fn spotify_play(app: AppHandle, uri: String) -> Res<()> {
    if !uri.starts_with("spotify:playlist:") {
        return Err("That is not a playlist.".into());
    }
    let s = app.state::<Spotify>();
    let body = json!({ "context_uri": uri });
    s.run(&app, |store| {
        match s.ask(store, "PUT", "/player/play", Some(&body)) {
            Err(Fail::Idle) => {}
            r => return r.map(drop),
        }
        let pc = std::env::var("COMPUTERNAME").unwrap_or_default();
        let mut opened = false;
        let until = Instant::now() + Duration::from_secs(14);
        while Instant::now() < until {
            if let Some(id) = pick(&s.ask(store, "GET", "/player/devices", None)?, &pc) {
                match s.ask(store, "PUT", &format!("/player/play?device_id={}", http::encode(&id)), Some(&body)) {
                    Err(Fail::Idle) => {}
                    r => return r.map(drop),
                }
            } else if !opened {
                opened = true;
                if !system::hands_off("open spotify:") {
                    crate::dock::open_uri("spotify:")?;
                }
            }
            std::thread::sleep(Duration::from_millis(1500));
        }
        Err(Fail::Idle)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_browser_that_was_sent_out_is_believed() {
        assert_eq!(answer("GET /callback?code=abc&state=right HTTP/1.1\r\n", "right"), Some(Ok("abc".into())));
        assert_eq!(answer("GET /callback?state=right&code=abc HTTP/1.1\r\n", "right"), Some(Ok("abc".into())));
        assert_eq!(answer("GET /callback?code=abc&state=wrong HTTP/1.1\r\n", "right"), None);
        assert_eq!(answer("GET /callback?code=abc HTTP/1.1\r\n", "right"), None);
        assert_eq!(answer("GET /favicon.ico HTTP/1.1\r\n", "right"), None);
        assert_eq!(answer("POST /callback?code=abc&state=right HTTP/1.1\r\n", "right"), None);
        assert!(matches!(answer("GET /callback?error=access_denied&state=right HTTP/1.1\r\n", "right"), Some(Err(_))));
    }

    #[test]
    fn playlists_are_read_in_both_forms() {
        let new = json!({"uri": "spotify:playlist:1", "name": "Rain", "owner": {"display_name": "Robin"}, "items": {"total": 12}, "images": null});
        assert_eq!(playlist(&new).unwrap().total, 12);
        let old = json!({"uri": "spotify:playlist:1", "name": "", "tracks": {"total": 7}, "images": [{"url": "big", "width": 640}, {"url": "mid", "width": 300}, {"url": "small", "width": 60}]});
        let p = playlist(&old).unwrap();
        assert_eq!((p.total, p.name.as_str(), p.art.as_deref()), (7, "Untitled", Some("mid")));
        assert_eq!(art(&json!([{"url": "own", "width": null}])).as_deref(), Some("own"));
    }

    #[test]
    fn songs_and_episodes_are_read() {
        let s = song(&json!({"uri": "u", "name": "A", "artists": [{"name": "X"}, {"name": "Y"}], "duration_ms": 1000, "album": {"images": []}})).unwrap();
        assert_eq!((s.by.as_str(), s.ms), ("X, Y", 1000));
        let e = song(&json!({"uri": "u", "name": "B", "show": {"name": "Pod"}, "images": [{"url": "i", "width": 300}]})).unwrap();
        assert_eq!((e.by.as_str(), e.art.as_deref()), ("Pod", Some("i")));
        assert!(song(&Value::Null).is_none());
    }

    #[test]
    fn this_pc_is_played_on_first() {
        let d = json!({"devices": [{"id": "phone", "type": "Smartphone", "name": "Phone"}, {"id": "other", "type": "Computer", "name": "LAPTOP"}, {"id": "here", "type": "Computer", "name": "desk"}]});
        assert_eq!(pick(&d, "DESK").as_deref(), Some("here"));
        assert_eq!(pick(&d, "NONE").as_deref(), Some("other"));
        assert_eq!(pick(&json!({"devices": [{"id": "p", "type": "Smartphone", "name": "Phone"}]}), "DESK"), None);
    }
}
