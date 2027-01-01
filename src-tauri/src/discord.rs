//! The current Discord call, over the local connection Discord's own app offers (RPC). It needs an application the
//! user registers with Discord, and their approval inside Discord. A bot could not see any of this.
//! Reference: https://docs.discord.com/developers/topics/rpc

use crate::http;
use crate::store::{err, protect, Res, Store};
use parking_lot::Mutex;
use rusqlite::{params, OptionalExtension};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};
use windows::core::PCWSTR;
use windows::Win32::Foundation::*;
use windows::Win32::Security::Cryptography::*;
use windows::Win32::Storage::FileSystem::*;
use windows::Win32::System::Threading::{CreateEventW, ResetEvent, SetEvent, WaitForMultipleObjects, WaitForSingleObject};
use windows::Win32::System::IO::{CancelIoEx, GetOverlappedResult, OVERLAPPED};

const SCOPES: [&str; 4] = ["identify", "rpc", "rpc.voice.read", "rpc.voice.write"];
const HANDSHAKE: u32 = 0;
const FRAME: u32 = 1;
const CLOSE: u32 = 2;
const PING: u32 = 3;
const PONG: u32 = 4;

#[derive(Serialize, Clone, PartialEq, Debug, Default)]
pub struct Member {
    pub id: String,
    pub name: String,
    pub avatar: Option<String>,
    pub mute: bool,
    pub deaf: bool,
    pub speaking: bool,
}

#[derive(Serialize, Clone, PartialEq, Debug, Default)]
pub struct Call {
    pub id: String,
    pub name: String,
    pub guild: Option<String>,
    pub members: Vec<Member>,
}

#[derive(Serialize, Clone, PartialEq, Debug, Default)]
pub struct View {
    /// `off`, `needs-id`, `closed` (Discord is not running), `connecting`, `sign-in`, `approve` or `ready`.
    pub status: &'static str,
    pub error: Option<String>,
    pub user: Option<Member>,
    pub call: Option<Call>,
    pub mute: bool,
    pub deaf: bool,
}

// What to do next, kept apart from the pipe so the conversation can be tested without Discord ----------------------

#[derive(Debug, PartialEq)]
enum Do {
    Send { cmd: &'static str, evt: Option<&'static str>, args: Value },
    /// Swap an authorisation code for a token.
    Exchange(String),
    /// The token was refused.
    Renew,
}

fn send(cmd: &'static str, args: Value) -> Do {
    Do::Send { cmd, evt: None, args }
}

const CALL_EVENTS: [&str; 5] = ["VOICE_STATE_CREATE", "VOICE_STATE_UPDATE", "VOICE_STATE_DELETE", "SPEAKING_START", "SPEAKING_STOP"];

fn listen(cmd: &'static str, channel: &str) -> Vec<Do> {
    CALL_EVENTS.iter().map(|e| Do::Send { cmd, evt: Some(e), args: json!({"channel_id": channel}) }).collect()
}

fn member(v: &Value) -> Option<Member> {
    let u = &v["user"];
    let s = &v["voice_state"];
    let on = |k: &str| s[k] == true;
    let text = |v: &Value| v.as_str().filter(|s| !s.is_empty()).map(String::from);
    Some(Member {
        id: text(&u["id"])?,
        name: text(&v["nick"]).or_else(|| text(&u["global_name"])).or_else(|| text(&u["username"]))?,
        avatar: text(&u["avatar"]),
        mute: on("mute") || on("self_mute") || on("suppress"),
        deaf: on("deaf") || on("self_deaf"),
        speaking: false,
    })
}

impl View {
    /// Applies one message from Discord and says what to answer.
    fn on(&mut self, m: &Value, token: Option<&str>) -> Vec<Do> {
        let d = &m["data"];
        let cmd = m["cmd"].as_str().unwrap_or("");
        let evt = m["evt"].as_str().unwrap_or("");
        if evt == "ERROR" {
            let text = d["message"].as_str().unwrap_or("Discord refused the request.").to_string();
            return match cmd {
                "AUTHENTICATE" => vec![Do::Renew],
                "AUTHORIZE" => {
                    self.status = "sign-in";
                    self.error = Some(text);
                    vec![]
                }
                // A server whose name cannot be read still has a usable call.
                "GET_GUILD" | "SUBSCRIBE" | "UNSUBSCRIBE" => vec![],
                _ => {
                    self.error = Some(text);
                    vec![]
                }
            };
        }
        match (cmd, evt) {
            ("DISPATCH", "READY") => match token {
                Some(t) => vec![send("AUTHENTICATE", json!({"access_token": t}))],
                None => {
                    self.status = "sign-in";
                    vec![]
                }
            },
            ("AUTHORIZE", _) => d["code"].as_str().map(|c| Do::Exchange(c.into())).into_iter().collect(),
            ("AUTHENTICATE", _) => {
                self.status = "ready";
                self.error = None;
                self.user = member(&json!({"user": d["user"]}));
                let sub = |e| Do::Send { cmd: "SUBSCRIBE", evt: Some(e), args: json!({}) };
                vec![
                    sub("VOICE_CHANNEL_SELECT"),
                    sub("VOICE_SETTINGS_UPDATE"),
                    send("GET_VOICE_SETTINGS", json!({})),
                    send("GET_SELECTED_VOICE_CHANNEL", json!({})),
                ]
            }
            ("DISPATCH", "VOICE_CHANNEL_SELECT") => {
                let next = d["channel_id"].as_str();
                let mut out = vec![];
                if let Some(c) = self.call.as_ref().filter(|c| Some(c.id.as_str()) != next) {
                    out = listen("UNSUBSCRIBE", &c.id);
                    self.call = None;
                }
                if next.is_some() {
                    out.push(send("GET_SELECTED_VOICE_CHANNEL", json!({})));
                }
                out
            }
            ("GET_SELECTED_VOICE_CHANNEL", _) => {
                let Some(id) = d["id"].as_str() else {
                    self.call = None;
                    return vec![];
                };
                let known = self.call.as_ref().is_some_and(|c| c.id == id);
                let talking: HashSet<String> = self.call.iter().flat_map(|c| &c.members).filter(|m| m.speaking).map(|m| m.id.clone()).collect();
                let mut members: Vec<Member> = d["voice_states"].as_array().into_iter().flatten().filter_map(member).collect();
                members.iter_mut().for_each(|m| m.speaking = talking.contains(&m.id));
                let guild = self.call.take().filter(|_| known).and_then(|c| c.guild);
                self.call = Some(Call { id: id.into(), name: d["name"].as_str().unwrap_or("").into(), guild, members });
                let mut out = if known { vec![] } else { listen("SUBSCRIBE", id) };
                if let Some(g) = d["guild_id"].as_str().filter(|_| !known) {
                    out.push(send("GET_GUILD", json!({"guild_id": g})));
                }
                out
            }
            ("GET_GUILD", _) => {
                if let Some(c) = &mut self.call {
                    c.guild = d["name"].as_str().map(String::from);
                }
                vec![]
            }
            ("DISPATCH", "VOICE_STATE_CREATE" | "VOICE_STATE_UPDATE") => {
                if let (Some(c), Some(mut m)) = (&mut self.call, member(d)) {
                    match c.members.iter_mut().find(|x| x.id == m.id) {
                        Some(x) => {
                            m.speaking = x.speaking && !m.mute;
                            *x = m;
                        }
                        None => c.members.push(m),
                    }
                }
                vec![]
            }
            ("DISPATCH", "VOICE_STATE_DELETE") => {
                if let Some(c) = &mut self.call {
                    c.members.retain(|m| Some(m.id.as_str()) != d["user"]["id"].as_str());
                }
                vec![]
            }
            ("DISPATCH", "SPEAKING_START" | "SPEAKING_STOP") => {
                if let Some(m) = self.call.iter_mut().flat_map(|c| &mut c.members).find(|m| Some(m.id.as_str()) == d["user_id"].as_str()) {
                    m.speaking = evt == "SPEAKING_START";
                }
                vec![]
            }
            ("GET_VOICE_SETTINGS" | "SET_VOICE_SETTINGS", _) | ("DISPATCH", "VOICE_SETTINGS_UPDATE") => {
                if let Some(x) = d["mute"].as_bool() {
                    self.mute = x;
                }
                if let Some(x) = d["deaf"].as_bool() {
                    self.deaf = x;
                }
                vec![]
            }
            _ => vec![],
        }
    }
}

// The pipe --------------------------------------------------------------------------------------------------------

/// One named pipe, read without blocking so that commands can be sent while waiting for news.
struct Pipe {
    h: HANDLE,
    ready: HANDLE,
    wrote: HANDLE,
    ov: Box<OVERLAPPED>,
    buf: Box<[u8; 16384]>,
    inbox: Vec<u8>,
}

fn pipe_name() -> String {
    #[cfg(debug_assertions)]
    if let Ok(p) = std::env::var("AURA_DISCORD_PIPE") {
        return p;
    }
    r"\\.\pipe\discord-ipc-".into()
}

fn token_url() -> String {
    #[cfg(debug_assertions)]
    if let Ok(p) = std::env::var("AURA_DISCORD_TOKEN_URL") {
        return p;
    }
    "https://discord.com/api/oauth2/token".into()
}

impl Pipe {
    fn open() -> Option<Pipe> {
        (0..10).find_map(|i| unsafe {
            let name = crate::monitors::wide(&format!("{}{i}", pipe_name()));
            let h = CreateFileW(
                PCWSTR(name.as_ptr()),
                GENERIC_READ.0 | GENERIC_WRITE.0,
                FILE_SHARE_NONE,
                None,
                OPEN_EXISTING,
                FILE_FLAG_OVERLAPPED,
                None,
            )
            .ok()?;
            let (ready, wrote) = (CreateEventW(None, true, false, None).ok()?, CreateEventW(None, true, false, None).ok()?);
            let mut p = Pipe { h, ready, wrote, ov: Box::default(), buf: Box::new([0; 16384]), inbox: vec![] };
            p.start().ok()?;
            Some(p)
        })
    }

    fn start(&mut self) -> Res<()> {
        unsafe {
            *self.ov = OVERLAPPED { hEvent: self.ready, ..Default::default() };
            ResetEvent(self.ready).map_err(err)?;
            match ReadFile(self.h, Some(&mut self.buf[..]), None, Some(&mut *self.ov)) {
                Err(e) if e.code() != ERROR_IO_PENDING.to_hresult() => Err(err(e)),
                _ => Ok(()),
            }
        }
    }

    /// Collects what has arrived and keeps listening.
    fn collect(&mut self) -> Res<()> {
        let mut n = 0;
        unsafe { GetOverlappedResult(self.h, &*self.ov, &mut n, false).map_err(err)? };
        self.inbox.extend_from_slice(&self.buf[..n as usize]);
        self.start()
    }

    fn take(&mut self) -> Res<Option<(u32, Value)>> {
        unframe(&mut self.inbox)
    }

    fn write(&self, op: u32, v: &Value) -> Res<()> {
        let bytes = frame(op, v);
        unsafe {
            ResetEvent(self.wrote).map_err(err)?;
            let mut ov = OVERLAPPED { hEvent: self.wrote, ..Default::default() };
            if let Err(e) = WriteFile(self.h, Some(&bytes), None, Some(&mut ov)) {
                if e.code() != ERROR_IO_PENDING.to_hresult() {
                    return Err(err(e));
                }
            }
            if WaitForSingleObject(self.wrote, 4000) != WAIT_OBJECT_0 {
                let _ = CancelIoEx(self.h, Some(&ov));
                let _ = GetOverlappedResult(self.h, &ov, &mut 0, true);
                return Err("Discord stopped answering.".into());
            }
            let mut n = 0;
            GetOverlappedResult(self.h, &ov, &mut n, false).map_err(err)
        }
    }
}

impl Drop for Pipe {
    fn drop(&mut self) {
        unsafe {
            // The buffer must outlive any read still in progress.
            let _ = CancelIoEx(self.h, None);
            let _ = GetOverlappedResult(self.h, &*self.ov, &mut 0, true);
            for h in [self.h, self.ready, self.wrote] {
                let _ = CloseHandle(h);
            }
        }
    }
}

fn frame(op: u32, v: &Value) -> Vec<u8> {
    let body = v.to_string();
    let mut b = op.to_le_bytes().to_vec();
    b.extend((body.len() as u32).to_le_bytes());
    b.extend(body.as_bytes());
    b
}

fn unframe(b: &mut Vec<u8>) -> Res<Option<(u32, Value)>> {
    if b.len() < 8 {
        return Ok(None);
    }
    let word = |i: usize| u32::from_le_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]]);
    let (op, n) = (word(0), word(4) as usize);
    if n > 8 << 20 {
        return Err("Discord sent something unreadable.".into());
    }
    if b.len() < 8 + n {
        return Ok(None);
    }
    let v = serde_json::from_slice(&b[8..8 + n]).unwrap_or(Value::Null);
    b.drain(..8 + n);
    Ok(Some((op, v)))
}

// Signing in ------------------------------------------------------------------------------------------------------

pub fn base64url(b: &[u8]) -> String {
    const A: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = String::new();
    for c in b.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..=c.len() {
            out.push(A[(n >> (18 - 6 * i)) as usize & 63] as char);
        }
    }
    out
}

/// A one-time verifier and its challenge. With these no client secret is needed.
pub fn pkce() -> Res<(String, String)> {
    let mut r = [0u8; 48];
    unsafe { BCryptGenRandom(None, &mut r, BCRYPT_USE_SYSTEM_PREFERRED_RNG).ok().map_err(err)? };
    let verifier = base64url(&r);
    let challenge = challenge(&verifier)?;
    Ok((verifier, challenge))
}

fn challenge(verifier: &str) -> Res<String> {
    let mut h = [0u8; 32];
    unsafe { BCryptHash(BCRYPT_SHA256_ALG_HANDLE, None, verifier.as_bytes(), &mut h).ok().map_err(err)? };
    Ok(base64url(&h))
}

#[derive(Clone)]
struct Tokens {
    /// The application they belong to. Changing the ID makes them useless.
    client: String,
    access: String,
    refresh: Option<String>,
}

impl Store {
    fn discord_tokens(&self, client: &str) -> Option<Tokens> {
        let raw: Vec<u8> = self
            .db
            .lock()
            .query_row("SELECT value FROM secrets WHERE key='discord'", [], |r| r.get(0))
            .optional()
            .ok()??;
        let v: Value = serde_json::from_slice(&protect(&raw, false).ok()?).ok()?;
        let s = |k: &str| v[k].as_str().map(String::from);
        Some(Tokens { client: s("client")?, access: s("access")?, refresh: s("refresh") }).filter(|t| t.client == client)
    }

    fn discord_keep(&self, t: Option<&Tokens>) -> Res<()> {
        let db = self.db.lock();
        match t {
            None => db.execute("DELETE FROM secrets WHERE key='discord'", []),
            Some(t) => {
                let v = json!({"client": t.client, "access": t.access, "refresh": t.refresh}).to_string();
                let v = protect(v.as_bytes(), true)?;
                db.execute("INSERT OR REPLACE INTO secrets(key,value) VALUES('discord',?1)", params![v])
            }
        }
        .map(drop)
        .map_err(err)
    }
}

fn token(client: &str, fields: &[(&str, &str)]) -> Res<Tokens> {
    let mut all = vec![("client_id", client)];
    all.extend_from_slice(fields);
    let (code, text) = http::post_form(&token_url(), &all).map_err(|_| "Could not reach Discord.".to_string())?;
    let v: Value = serde_json::from_str(&text).unwrap_or_default();
    match v["access_token"].as_str() {
        Some(a) => Ok(Tokens { client: client.into(), access: a.into(), refresh: v["refresh_token"].as_str().map(String::from) }),
        None => Err(format!(
            "Discord did not complete the sign-in ({}).",
            v["error_description"].as_str().or(v["error"].as_str()).unwrap_or(&format!("error {code}"))
        )),
    }
}

// The worker ------------------------------------------------------------------------------------------------------

enum Ask {
    Wake,
    SignIn,
    SignOut,
    Mute(bool),
    Deafen(bool),
    Leave,
}

pub struct Discord {
    tx: Mutex<Sender<Ask>>,
    /// Signalled with every request, so the pipe wait ends at once.
    poke: isize,
    now: Mutex<View>,
}

impl Discord {
    pub fn start(app: AppHandle) -> Self {
        let (tx, rx) = channel();
        let poke = unsafe { CreateEventW(None, false, false, None) }.map(|h| h.0 as isize).unwrap_or(0);
        std::thread::spawn(move || {
            unsafe {
                let _ = windows::Win32::System::Com::CoInitializeEx(None, windows::Win32::System::Com::COINIT_MULTITHREADED);
            }
            let _ = rx.recv(); // The first wake comes once the app holds this module.
            work(&app, &rx, HANDLE(poke as *mut _));
        });
        Self { tx: Mutex::new(tx), poke, now: Mutex::new(View { status: "off", ..Default::default() }) }
    }

    fn ask(&self, a: Ask) {
        let _ = self.tx.lock().send(a);
        unsafe {
            let _ = SetEvent(HANDLE(self.poke as *mut _));
        }
    }

    pub fn wake(&self) {
        self.ask(Ask::Wake);
    }
}

fn show(app: &AppHandle, v: &View) {
    let d = app.state::<Discord>();
    let mut now = d.now.lock();
    if *now != *v {
        *now = v.clone();
        drop(now);
        let _ = app.emit("discord:changed", v);
    }
}

fn configured(app: &AppHandle) -> Result<String, &'static str> {
    let store = app.state::<Store>();
    if !store.flag("/discord/enabled") {
        return Err("off");
    }
    let id = store.get("/discord/clientId").as_str().unwrap_or("").trim().to_string();
    if (15..=22).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_digit()) { Ok(id) } else { Err("needs-id") }
}

fn work(app: &AppHandle, rx: &Receiver<Ask>, poke: HANDLE) {
    let mut trouble: Option<String> = None;
    loop {
        let wait = match configured(app) {
            Err(status) => {
                trouble = None;
                show(app, &View { status, ..Default::default() });
                None
            }
            Ok(client) => match Pipe::open() {
                None => {
                    show(app, &View { status: "closed", error: trouble.take(), ..Default::default() });
                    Some(Duration::from_secs(10))
                }
                Some(p) => match converse(app, p, &client, rx, poke) {
                    End::Again => continue,
                    End::Lost(e) => {
                        show(app, &View { status: "closed", ..Default::default() });
                        trouble = e;
                        Some(Duration::from_secs(5))
                    }
                    End::Refused(e) => {
                        // Trying again cannot help until the settings change.
                        show(app, &View { status: "needs-id", error: Some(e), ..Default::default() });
                        None
                    }
                },
            },
        };
        let got = match wait {
            None => rx.recv().map_err(|_| RecvTimeoutError::Disconnected),
            Some(d) => rx.recv_timeout(d),
        };
        match got {
            Err(RecvTimeoutError::Disconnected) => return,
            Ok(Ask::SignOut) => drop(app.state::<Store>().discord_keep(None)),
            _ => {}
        }
    }
}

enum End {
    /// Settings changed: start over at once.
    Again,
    Lost(Option<String>),
    Refused(String),
}

fn converse(app: &AppHandle, mut pipe: Pipe, client: &str, rx: &Receiver<Ask>, poke: HANDLE) -> End {
    let store = app.state::<Store>();
    let mut view = View { status: "connecting", ..Default::default() };
    let mut tokens = store.discord_tokens(client);
    let mut verifier = String::new();
    let mut renewed = false;
    let mut nonce = 0u64;
    let began = Instant::now();
    let mut todo: Vec<Do> = vec![];
    show(app, &view);
    if let Err(e) = pipe.write(HANDSHAKE, &json!({"v": 1, "client_id": client})) {
        return End::Lost(Some(e));
    }
    loop {
        let stuck = view.status == "connecting" && began.elapsed() > Duration::from_secs(12);
        if stuck {
            return End::Lost(Some("Discord did not answer.".into()));
        }
        // `sign-in` and `ready` have nothing to time out, so they sleep until something happens.
        let limit = if view.status == "connecting" { 3000 } else { u32::MAX };
        let woke = unsafe { WaitForMultipleObjects(&[pipe.ready, poke], false, limit) };
        if woke == WAIT_OBJECT_0 {
            if let Err(e) = pipe.collect() {
                let _ = e; // Discord closed. That is not an error worth showing.
                return End::Lost(None);
            }
        }
        loop {
            match pipe.take() {
                Err(e) => return End::Lost(Some(e)),
                Ok(None) => break,
                Ok(Some((PING, v))) => drop(pipe.write(PONG, &v)),
                Ok(Some((CLOSE, v))) => {
                    let text = v["message"].as_str().unwrap_or("Discord closed the connection.").to_string();
                    return if v["code"] == 4000 { End::Refused("Discord does not know that application ID.".into()) } else { End::Lost(Some(text)) };
                }
                Ok(Some((_, v))) => todo.extend(view.on(&v, tokens.as_ref().map(|t| t.access.as_str()))),
            }
        }
        while let Ok(a) = rx.try_recv() {
            match a {
                Ask::Wake => {
                    if configured(app).as_deref() != Ok(client) {
                        return End::Again;
                    }
                }
                Ask::SignOut => {
                    let _ = store.discord_keep(None);
                    return End::Again;
                }
                Ask::SignIn if view.status == "sign-in" => match pkce() {
                    Ok((v, c)) => {
                        verifier = v;
                        view.status = "approve";
                        view.error = None;
                        todo.push(send(
                            "AUTHORIZE",
                            json!({"client_id": client, "scopes": SCOPES, "code_challenge": c, "code_challenge_method": "S256"}),
                        ));
                    }
                    Err(e) => view.error = Some(e),
                },
                Ask::SignIn => {}
                _ if view.status != "ready" => {}
                // Discord accepts one change at a time.
                Ask::Mute(on) => todo.push(send("SET_VOICE_SETTINGS", json!({"mute": on}))),
                Ask::Deafen(on) => todo.push(send("SET_VOICE_SETTINGS", json!({"deaf": on}))),
                Ask::Leave => todo.push(send("SELECT_VOICE_CHANNEL", json!({"channel_id": null}))),
            }
        }
        for d in std::mem::take(&mut todo) {
            let fresh = match d {
                Do::Send { cmd, evt, args } => {
                    nonce += 1;
                    let mut m = json!({"cmd": cmd, "args": args, "nonce": nonce.to_string()});
                    if let Some(e) = evt {
                        m["evt"] = json!(e);
                    }
                    if let Err(e) = pipe.write(FRAME, &m) {
                        return End::Lost(Some(e));
                    }
                    continue;
                }
                Do::Exchange(code) => {
                    view.status = "connecting";
                    token(client, &[("grant_type", "authorization_code"), ("code", &code), ("code_verifier", &verifier)])
                }
                Do::Renew => match tokens.as_ref().and_then(|t| t.refresh.clone()).filter(|_| !renewed) {
                    Some(r) => {
                        renewed = true;
                        token(client, &[("grant_type", "refresh_token"), ("refresh_token", &r)])
                    }
                    None => Err("Your Discord sign-in has expired.".into()),
                },
            };
            match fresh {
                Ok(t) => {
                    let _ = store.discord_keep(Some(&t));
                    todo.push(send("AUTHENTICATE", json!({"access_token": t.access})));
                    tokens = Some(t);
                }
                Err(e) => {
                    view.status = "sign-in";
                    view.error = Some(e);
                }
            }
        }
        show(app, &view);
        if !todo.is_empty() {
            unsafe {
                let _ = SetEvent(poke); // Send what signing in just queued without waiting for Discord.
            }
        }
    }
}

#[tauri::command]
pub fn discord_now(d: State<Discord>) -> View {
    d.now.lock().clone()
}

#[tauri::command]
pub fn discord_do(d: State<Discord>, action: String) -> Res<()> {
    let (mute, deaf) = {
        let v = d.now.lock();
        (v.mute, v.deaf)
    };
    d.ask(match action.as_str() {
        "sign-in" => Ask::SignIn,
        "sign-out" => Ask::SignOut,
        "retry" => Ask::Wake,
        "mute" => Ask::Mute(!mute),
        "deafen" => Ask::Deafen(!deaf),
        "leave" => Ask::Leave,
        _ => return Err("unknown action".into()),
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cmds(d: &[Do]) -> Vec<String> {
        d.iter()
            .map(|d| match d {
                Do::Send { cmd, evt, .. } => format!("{cmd}{}", evt.map(|e| format!(":{e}")).unwrap_or_default()),
                x => format!("{x:?}"),
            })
            .collect()
    }
    fn state(id: &str, mute: bool) -> Value {
        json!({"voice_state": {"self_mute": mute}, "user": {"id": id, "username": "u"}, "nick": format!("n{id}")})
    }

    #[test]
    fn frames_survive_being_split() {
        let mut all = frame(1, &json!({"a": "é"}));
        all.extend(frame(3, &json!({})));
        let mut b = vec![];
        let mut got = vec![];
        for x in all {
            b.push(x);
            while let Some(f) = unframe(&mut b).unwrap() {
                got.push(f);
            }
        }
        assert_eq!(got, vec![(1, json!({"a": "é"})), (3, json!({}))]);
        assert!(unframe(&mut vec![1, 0, 0, 0, 255, 255, 255, 255]).is_err());
    }

    #[test]
    fn pkce_matches_the_standard_example() {
        // RFC 7636, appendix B.
        assert_eq!(challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk").unwrap(), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
        let (v, _) = pkce().unwrap();
        assert_eq!(v.len(), 64);
    }

    #[test]
    fn tokens_are_encrypted_and_tied_to_their_application() {
        let s = Store::open(std::path::Path::new(":memory:")).unwrap();
        let t = Tokens { client: "1".into(), access: "plain-access".into(), refresh: None };
        s.discord_keep(Some(&t)).unwrap();
        let raw: Vec<u8> = s.db.lock().query_row("SELECT value FROM secrets", [], |r| r.get(0)).unwrap();
        assert!(!String::from_utf8_lossy(&raw).contains("plain-access"));
        assert_eq!(s.discord_tokens("1").unwrap().access, "plain-access");
        assert!(s.discord_tokens("2").is_none());
        s.discord_keep(None).unwrap();
        assert!(s.discord_tokens("1").is_none());
    }

    #[test]
    fn a_call_from_start_to_finish() {
        let mut v = View::default();
        let ready = json!({"cmd": "DISPATCH", "evt": "READY", "data": {}});
        assert!(v.on(&ready, None).is_empty());
        assert_eq!(v.status, "sign-in");
        assert_eq!(cmds(&v.on(&ready, Some("t"))), ["AUTHENTICATE"]);
        let after = v.on(&json!({"cmd": "AUTHENTICATE", "data": {"user": {"id": "1", "username": "me"}}}), Some("t"));
        assert_eq!(v.status, "ready");
        assert!(cmds(&after).contains(&"GET_SELECTED_VOICE_CHANNEL".to_string()));

        let joined = json!({"cmd": "GET_SELECTED_VOICE_CHANNEL", "data": {"id": "c", "guild_id": "g", "name": "Lounge", "voice_states": [state("1", false), state("2", true)]}});
        let out = cmds(&v.on(&joined, None));
        assert!(out.contains(&"SUBSCRIBE:SPEAKING_START".into()) && out.contains(&"GET_GUILD".into()));
        v.on(&json!({"cmd": "GET_GUILD", "data": {"name": "Friends"}}), None);
        v.on(&json!({"cmd": "DISPATCH", "evt": "SPEAKING_START", "data": {"user_id": "1"}}), None);
        let c = v.call.clone().unwrap();
        assert_eq!((c.guild.as_deref(), c.members[0].speaking, c.members[1].mute), (Some("Friends"), true, true));

        // Asking again must not subscribe twice or lose what is known.
        assert!(v.on(&joined, None).is_empty());
        assert!(v.call.as_ref().unwrap().members[0].speaking);
        assert_eq!(v.call.as_ref().unwrap().guild.as_deref(), Some("Friends"));

        v.on(&json!({"cmd": "DISPATCH", "evt": "VOICE_STATE_CREATE", "data": state("3", false)}), None);
        v.on(&json!({"cmd": "DISPATCH", "evt": "VOICE_STATE_DELETE", "data": state("2", false)}), None);
        assert_eq!(v.call.as_ref().unwrap().members.iter().map(|m| m.id.as_str()).collect::<Vec<_>>(), ["1", "3"]);
        v.on(&json!({"cmd": "DISPATCH", "evt": "VOICE_SETTINGS_UPDATE", "data": {"mute": true, "deaf": false}}), None);
        assert!(v.mute && !v.deaf);

        let out = v.on(&json!({"cmd": "DISPATCH", "evt": "VOICE_CHANNEL_SELECT", "data": {"channel_id": null}}), None);
        assert!(v.call.is_none() && cmds(&out).iter().all(|c| c.starts_with("UNSUBSCRIBE")));
    }

    #[test]
    fn refusals_are_told_apart() {
        let mut v = View { status: "approve", ..Default::default() };
        let no = |cmd: &str| json!({"cmd": cmd, "evt": "ERROR", "data": {"code": 1, "message": "nope"}});
        assert_eq!(v.on(&no("AUTHENTICATE"), None), vec![Do::Renew]);
        v.on(&no("AUTHORIZE"), None);
        assert_eq!((v.status, v.error.as_deref()), ("sign-in", Some("nope")));
        v.error = None;
        v.on(&no("GET_GUILD"), None);
        assert!(v.error.is_none());
    }
}
