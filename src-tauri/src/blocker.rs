//! Website blocking without administrator rights. While a block is on, Windows' proxy setting for this account
//! points browsers at a small rule file served by AURA on this PC: listed sites are refused, everything else goes
//! straight to the internet as before and never passes through AURA. The setting in use before is recorded first and
//! put back when the block ends, when AURA closes, and by the uninstaller.

use crate::focus::Focus;
use crate::store::{err, Res, Store};
use crate::system::hands_off;
use parking_lot::{Condvar, Mutex};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};
use windows::core::PWSTR;
use windows::Win32::Foundation::{GlobalFree, HGLOBAL};
use windows::Win32::Networking::WinInet::*;
use windows::Win32::System::SystemInformation::GetLocalTime;

const KEY: &str = "proxy";
/// Ours always looks like this, so one left behind by a crash is recognised.
const OURS: &str = "http://127.0.0.1:";

#[derive(Serialize, Clone, PartialEq, Default, Debug)]
pub struct View {
    active: bool,
    /// `now`, `focus` or `schedule`.
    why: Option<&'static str>,
    /// When a scheduled block ends, HH:MM.
    until: Option<String>,
    problem: Option<String>,
    #[cfg(debug_assertions)]
    rules: Option<String>,
}

#[derive(Default)]
struct Shared {
    view: View,
    woken: u64,
}
#[derive(Clone, Default)]
pub struct Blocker(Arc<(Mutex<Shared>, Condvar)>);

// When ------------------------------------------------------------------------------------------------------

/// Day of the week (Sunday is 0) and minute of the day.
fn clock() -> (u16, u32) {
    let t = unsafe { GetLocalTime() };
    (t.wDayOfWeek, t.wHour as u32 * 60 + t.wMinute as u32)
}
fn minutes(s: &Value) -> Option<u32> {
    let (h, m) = s.as_str()?.split_once(':')?;
    Some(h.parse::<u32>().ok().filter(|h| *h < 24)? * 60 + m.parse::<u32>().ok().filter(|m| *m < 60)?)
}
/// Why sites are blocked at this moment, and until when.
fn reason(cfg: &Value, focusing: bool, (day, now): (u16, u32)) -> Option<(&'static str, Option<String>)> {
    if cfg["enabled"] != true || cfg["sites"].as_array().is_none_or(|s| s.is_empty()) {
        return None;
    }
    if cfg["now"] == true {
        return Some(("now", None));
    }
    if cfg["focus"] == true && focusing {
        return Some(("focus", None));
    }
    for s in cfg["schedule"].as_array().into_iter().flatten() {
        let (Some(from), Some(to)) = (minutes(&s["from"]), minutes(&s["to"])) else { continue };
        let on = |d: u16| s["days"].as_array().is_some_and(|l| l.iter().any(|x| x == d));
        let hit = if from < to {
            on(day) && (from..to).contains(&now)
        } else {
            // Past midnight it still belongs to the evening before.
            (on(day) && now >= from) || (on((day + 6) % 7) && now < to)
        };
        if hit {
            return Some(("schedule", s["to"].as_str().map(String::from)));
        }
    }
    None
}

// Rules -----------------------------------------------------------------------------------------------------

/// A plain host name, so nothing else can end up inside the rule file.
fn host(s: &str) -> Option<String> {
    let h = s.trim().trim_matches('.').to_ascii_lowercase();
    let h = h.strip_prefix("www.").unwrap_or(&h);
    let ok = h.len() < 254 && h.contains('.') && h.split('.').all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'));
    ok.then(|| h.to_string())
}
fn hosts(cfg: &Value) -> Vec<String> {
    let mut v: Vec<String> = cfg["sites"].as_array().into_iter().flatten().filter_map(|s| host(s.as_str()?)).collect();
    v.sort();
    v.dedup();
    v
}
fn rules(hosts: &[String], port: u16) -> String {
    format!(
        "function FindProxyForURL(url, host) {{\n  var h = '.' + host.toLowerCase(), b = {};\n  for (var i = 0; i < b.length; i++) if (h.slice(-b[i].length - 1) === '.' + b[i]) return 'PROXY 127.0.0.1:{port}';\n  return 'DIRECT';\n}}\n",
        json!(hosts)
    )
}

/// Serves the rule file and turns away whatever the rules send here.
struct Server {
    port: u16,
    stop: Arc<AtomicBool>,
}
impl Server {
    fn start(list: Arc<Mutex<Vec<String>>>) -> Res<Self> {
        let l = TcpListener::bind("127.0.0.1:0").map_err(err)?;
        let port = l.local_addr().map_err(err)?.port();
        let stop = Arc::new(AtomicBool::new(false));
        let s = stop.clone();
        std::thread::spawn(move || {
            for c in l.incoming() {
                if s.load(Ordering::Relaxed) {
                    return;
                }
                let Ok(c) = c else { continue };
                let list = list.clone();
                std::thread::spawn(move || answer(c, &list, port));
            }
        });
        Ok(Server { port, stop })
    }
}
impl Drop for Server {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        // Wakes it up to notice.
        let _ = TcpStream::connect(("127.0.0.1", self.port));
    }
}

const PAGE: &str = "<!doctype html><meta charset=utf-8><title>Blocked</title><style>body{margin:0;height:100vh;display:grid;place-content:center;text-align:center;background:#1d1636;color:#f1eafc;font:300 1rem 'Segoe UI',sans-serif}h1{font-weight:300;font-size:2rem;margin:0 0 .5rem}p{margin:0;opacity:.75}</style><h1>Not now</h1><p>You asked AURA to block this site. Change it under Website blocking.</p>";

fn answer(mut c: TcpStream, list: &Mutex<Vec<String>>, port: u16) {
    let _ = c.set_read_timeout(Some(Duration::from_secs(3)));
    let (mut head, mut b) = (vec![], [0u8; 2048]);
    while !head.windows(4).any(|w| w == b"\r\n\r\n") && head.len() < 16384 {
        match c.read(&mut b) {
            Ok(n) if n > 0 => head.extend_from_slice(&b[..n]),
            _ => break,
        }
    }
    let line = String::from_utf8_lossy(&head);
    let mut words = line.split_whitespace();
    let (_, what) = (words.next(), words.next().unwrap_or(""));
    let (status, kind, body) = if what.starts_with("/rules-") {
        ("200 OK", "application/x-ns-proxy-autoconfig", rules(&list.lock(), port))
    } else {
        // For secure sites the browser shows its own "cannot connect" page; only plain ones can show ours.
        ("403 Blocked by AURA", "text/html", PAGE.to_string())
    };
    // In one piece: written directly, every part would be a packet of its own.
    let reply = format!("HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{body}", body.len());
    let _ = c.write_all(reply.as_bytes());
}

// Windows' setting ------------------------------------------------------------------------------------------

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
struct Proxy {
    flags: u32,
    script: String,
}

fn option(what: INTERNET_PER_CONN, value: INTERNET_PER_CONN_OPTIONW_0) -> INTERNET_PER_CONN_OPTIONW {
    INTERNET_PER_CONN_OPTIONW { dwOption: what, Value: value }
}
fn list(o: &mut [INTERNET_PER_CONN_OPTIONW]) -> INTERNET_PER_CONN_OPTION_LISTW {
    INTERNET_PER_CONN_OPTION_LISTW { dwSize: size_of::<INTERNET_PER_CONN_OPTION_LISTW>() as u32, pszConnection: PWSTR::null(), dwOptionCount: o.len() as u32, dwOptionError: 0, pOptions: o.as_mut_ptr() }
}
unsafe fn proxy_get() -> Res<Proxy> {
    let mut o = [option(INTERNET_PER_CONN_FLAGS, INTERNET_PER_CONN_OPTIONW_0 { dwValue: 0 }), option(INTERNET_PER_CONN_AUTOCONFIG_URL, INTERNET_PER_CONN_OPTIONW_0 { pszValue: PWSTR::null() })];
    let mut l = list(&mut o);
    let mut n = l.dwSize;
    InternetQueryOptionW(None, INTERNET_OPTION_PER_CONNECTION_OPTION, Some(&mut l as *mut _ as *mut _), &mut n).map_err(err)?;
    let p = o[1].Value.pszValue;
    let script = if p.is_null() { String::new() } else { p.to_string().unwrap_or_default() };
    if !p.is_null() {
        let _ = GlobalFree(Some(HGLOBAL(p.0 as *mut _)));
    }
    Ok(Proxy { flags: o[0].Value.dwValue, script })
}
unsafe fn proxy_set(p: &Proxy) -> Res<()> {
    if hands_off(&format!("proxy {p:?}")) {
        return Ok(());
    }
    let mut w = crate::monitors::wide(&p.script);
    let mut o = [option(INTERNET_PER_CONN_FLAGS, INTERNET_PER_CONN_OPTIONW_0 { dwValue: p.flags }), option(INTERNET_PER_CONN_AUTOCONFIG_URL, INTERNET_PER_CONN_OPTIONW_0 { pszValue: PWSTR(w.as_mut_ptr()) })];
    let l = list(&mut o);
    InternetSetOptionW(None, INTERNET_OPTION_PER_CONNECTION_OPTION, Some(&l as *const _ as *const _), l.dwSize).map_err(err)?;
    // Tells running browsers.
    let _ = InternetSetOptionW(None, INTERNET_OPTION_SETTINGS_CHANGED, None, 0);
    let _ = InternetSetOptionW(None, INTERNET_OPTION_REFRESH, None, 0);
    Ok(())
}

fn engage(store: &Store, url: &str) -> Res<()> {
    let now = unsafe { proxy_get() }?;
    if !now.script.starts_with(OURS) {
        if now.flags & (PROXY_TYPE_PROXY | PROXY_TYPE_AUTO_PROXY_URL) != 0 {
            return Err("This PC already goes through a proxy, perhaps from a VPN, work or school. AURA leaves it alone, so sites cannot be blocked.".into());
        }
        store.backup_once(KEY, &serde_json::to_string(&now).map_err(err)?)?;
    }
    // Automatic detection would be tried before the rules and delay every browser start.
    unsafe { proxy_set(&Proxy { flags: (now.flags & !PROXY_TYPE_AUTO_DETECT) | PROXY_TYPE_AUTO_PROXY_URL | PROXY_TYPE_DIRECT, script: url.into() }) }
}

/// Puts the proxy setting back. Something another program set meanwhile is left alone.
pub fn release(store: &Store) -> Res<()> {
    let Some(old) = store.backup(KEY) else { return Ok(()) };
    let ours = unsafe { proxy_get() }?.script.starts_with(OURS);
    if ours || hands_off("proxy check") {
        unsafe { proxy_set(&serde_json::from_str(&old).map_err(err)?) }?;
    }
    store.backup_clear(KEY);
    Ok(())
}

// Keeping time ----------------------------------------------------------------------------------------------

impl Blocker {
    pub fn start(app: AppHandle) -> Self {
        let b = Blocker::default();
        let inner = b.0.clone();
        std::thread::spawn(move || {
            let store = app.state::<Store>();
            // One left behind by a crash or a shutdown.
            if let Err(e) = release(&store) {
                eprintln!("[block] {e}");
            }
            let listed = Arc::new(Mutex::new(vec![]));
            let mut server: Option<Server> = None;
            let mut shown = String::new();
            loop {
                let woken = inner.0.lock().woken;
                let cfg = store.get("/blocking");
                let hit = reason(&cfg, app.state::<Focus>().working(), clock());
                let mut view = View::default();
                let mut keep = false;
                if let Some((why, until)) = hit {
                    let sites = hosts(&cfg);
                    *listed.lock() = sites.clone();
                    // Browsers keep a rule file until its address changes, so the address names its contents.
                    let tag = crate::monitors::hash(&sites.join(" "));
                    let mut turn = || -> Res<()> {
                        if server.is_some() && shown.contains(&tag) {
                            return Ok(());
                        }
                        if server.is_none() {
                            server = Some(Server::start(listed.clone())?);
                        }
                        let url = format!("{OURS}{}/rules-{tag}.pac", server.as_ref().map_or(0, |s| s.port));
                        engage(&store, &url)?;
                        shown = url;
                        Ok(())
                    };
                    match turn() {
                        Ok(()) => {
                            keep = true;
                            view = View { active: true, why: Some(why), until, ..Default::default() };
                            #[cfg(debug_assertions)]
                            {
                                view.rules = Some(shown.clone());
                            }
                        }
                        Err(e) => view.problem = Some(e),
                    }
                }
                if !keep {
                    if let Err(e) = release(&store) {
                        view.problem = Some(e);
                    }
                    server = None;
                    shown.clear();
                }
                let mut s = inner.0.lock();
                if s.view != view {
                    s.view = view.clone();
                    let _ = app.emit("block:changed", view);
                }
                if s.woken != woken {
                    continue;
                }
                // Only a schedule needs the clock. Each check is at the start of a minute.
                let timed = cfg["enabled"] == true && cfg["schedule"].as_array().is_some_and(|l| !l.is_empty());
                if timed {
                    let past = unsafe { GetLocalTime() }.wSecond as u64;
                    inner.1.wait_for(&mut s, Duration::from_secs(61 - past.min(60)));
                } else {
                    inner.1.wait(&mut s);
                }
            }
        });
        b
    }

    /// Called when the settings or the focus session change.
    pub fn wake(&self) {
        self.0 .0.lock().woken += 1;
        self.0 .1.notify_all();
    }
}

#[tauri::command]
pub fn block_state(b: State<Blocker>) -> View {
    b.0 .0.lock().view.clone()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_when_asked() {
        let at = |h: u32, m: u32| h * 60 + m;
        let mut c = json!({"enabled": true, "sites": ["a.com"], "now": false, "focus": true, "schedule": [
            {"days": [1, 2], "from": "09:00", "to": "17:00"}, {"days": [5], "from": "22:30", "to": "01:00"}]});
        let why = |c: &Value, f, t| reason(c, f, t).map(|r| r.0);
        assert_eq!(why(&c, false, (1, at(9, 0))), Some("schedule"));
        assert_eq!(reason(&c, false, (1, at(16, 59))).unwrap().1.as_deref(), Some("17:00"));
        assert_eq!(why(&c, false, (1, at(17, 0))), None);
        assert_eq!(why(&c, false, (3, at(10, 0))), None);
        // Friday night into Saturday.
        assert_eq!(why(&c, false, (5, at(23, 0))), Some("schedule"));
        assert_eq!(why(&c, false, (6, at(0, 59))), Some("schedule"));
        assert_eq!(why(&c, false, (5, at(0, 30))), None);
        assert_eq!(why(&c, true, (3, 0)), Some("focus"));
        c["now"] = json!(true);
        assert_eq!(why(&c, false, (3, 0)), Some("now"));
        c["sites"] = json!([]);
        assert_eq!(why(&c, true, (3, 0)), None);
        c["sites"] = json!(["a.com"]);
        c["enabled"] = json!(false);
        assert_eq!(why(&c, true, (1, at(10, 0))), None);
    }

    #[test]
    fn only_host_names_reach_the_rules() {
        assert_eq!(host("WWW.YouTube.com."), Some("youtube.com".into()));
        for bad in ["localhost", "a.com');alert(1)//", "", "a b.com", "a..com", "https://a.com"] {
            assert_eq!(host(bad), None, "{bad}");
        }
    }

    #[test]
    fn serves_rules_and_refuses_the_rest() {
        let s = Server::start(Arc::new(Mutex::new(vec!["a.com".into()]))).unwrap();
        let ask = |line: &str| {
            let mut c = TcpStream::connect(("127.0.0.1", s.port)).unwrap();
            write!(c, "{line}\r\nHost: x\r\n\r\n").unwrap();
            let mut t = String::new();
            c.read_to_string(&mut t).unwrap();
            t
        };
        let r = ask("GET /rules-1.pac HTTP/1.1");
        assert!(r.starts_with("HTTP/1.1 200") && r.contains(r#"["a.com"]"#) && r.contains(&format!("PROXY 127.0.0.1:{}", s.port)), "{r}");
        assert!(ask("CONNECT a.com:443 HTTP/1.1").starts_with("HTTP/1.1 403"));
        assert!(ask("GET http://a.com/ HTTP/1.1").contains("Not now"));
    }

    /// Writes the account's real proxy setting back unchanged.
    #[test]
    #[ignore]
    fn windows_accepts_its_own_setting() {
        let p = unsafe { proxy_get() }.unwrap();
        println!("flags {}, script {}", p.flags, !p.script.is_empty());
        unsafe { proxy_set(&p) }.unwrap();
        assert_eq!(unsafe { proxy_get() }.unwrap(), p);
    }
}
