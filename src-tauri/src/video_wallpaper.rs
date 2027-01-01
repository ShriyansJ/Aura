//! Moving wallpapers drawn by AURA itself.
//!
//! Each display with a video gets a small player of its own: this same program started with `--video-wallpaper`. It
//! places one window behind the desktop icons and draws on it with the PC's own video decoder, without sound. A
//! driver that falls over takes the player with it and not AURA, and the picture of the video set as the ordinary
//! wallpaper is then what shows. Players are told to pause while nobody can see them, and end with AURA.

use crate::monitors::{wide, Monitor};
use crate::store::{err, Res, Store};
use crate::system;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};
use windows::core::{implement, Interface, BSTR, PCWSTR};
use windows::Win32::Foundation::*;
use windows::Win32::Graphics::Direct3D::{D3D_DRIVER_TYPE_HARDWARE, D3D_DRIVER_TYPE_WARP};
use windows::Win32::Graphics::Direct3D11::*;
use windows::Win32::Graphics::Dxgi::Common::*;
use windows::Win32::Graphics::Dxgi::*;
use windows::Win32::Graphics::Gdi::MapWindowPoints;
use windows::Win32::Media::MediaFoundation::*;
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED};
use windows::Win32::UI::HiDpi::{SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2};
use windows::Win32::UI::WindowsAndMessaging::*;

pub const KINDS: [&str; 6] = ["mp4", "m4v", "mov", "webm", "mkv", "wmv"];
pub const LIMIT: u64 = 1 << 30;
const NO_WINDOW: u32 = 0x0800_0000;
/// How a player ends when trying again would not help.
const CANNOT_PLAY: i32 = 2;
/// Explorer may still be starting, so this is worth a few more tries.
const CANNOT_PLACE: i32 = 3;

pub fn is_video(p: &Path) -> bool {
    p.extension().and_then(|e| e.to_str()).is_some_and(|e| KINDS.contains(&e.to_lowercase().as_str()))
}

// Looking after the players ---------------------------------------------------------------------------------------

/// What one player shows, and where.
#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct Spec {
    file: String,
    x: i32,
    y: i32,
    w: i32,
    h: i32,
    /// The part of the video to show: left, top, right and bottom, from 0 to 1.
    part: [f32; 4],
}

/// Cuts a video of `size` to a monitor the way `wallpaper::compose` cuts its picture, so the two line up.
pub fn spec(m: &Monitor, file: &Path, size: (u32, u32), cfg: &Value) -> Spec {
    let n = |k: &str, d: f64| cfg[k].as_f64().unwrap_or(d);
    let (iw, ih, w, h) = (size.0.max(1) as f64, size.1.max(1) as f64, m.w as f64, m.h as f64);
    let mut s = Spec { file: file.to_string_lossy().into(), x: m.x, y: m.y, w: m.w, h: m.h, part: [0.0, 0.0, 1.0, 1.0] };
    if cfg["fit"] == "fit" {
        // The blurred picture around it stays visible, because the window is only as large as the video.
        let k = (w / iw).min(h / ih);
        (s.w, s.h) = ((iw * k).round() as i32, (ih * k).round() as i32);
        (s.x, s.y) = (m.x + (m.w - s.w) / 2, m.y + (m.h - s.h) / 2);
        return s;
    }
    let (fx, fy, zoom) = if cfg["fit"] == "crop" { (n("focusX", 0.5), n("focusY", 0.5), n("zoom", 1.0)) } else { (0.5, 0.5, 1.0) };
    let k = (w / iw).max(h / ih) * zoom.clamp(1.0, 4.0);
    let (pw, ph) = ((w / k / iw).min(1.0), (h / k / ih).min(1.0));
    let (l, t) = ((1.0 - pw) * fx.clamp(0.0, 1.0), (1.0 - ph) * fy.clamp(0.0, 1.0));
    s.part = [l as f32, t as f32, (l + pw) as f32, (t + ph) as f32];
    s
}

#[derive(Default, Clone, Serialize)]
struct Seen {
    ready: bool,
    frames: u64,
    problem: Option<String>,
}
struct Player {
    serial: u64,
    spec: Spec,
    child: Child,
    talk: ChildStdin,
    paused: bool,
    seen: Arc<Mutex<Seen>>,
}
impl Player {
    fn end(mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[derive(Default)]
pub struct Videos {
    all: Mutex<(u64, HashMap<String, Player>)>,
    /// When players ended on their own, to stop trying after a few times.
    falls: Mutex<Vec<Instant>>,
}

fn itself(args: &[&str]) -> Res<Command> {
    let mut c = Command::new(std::env::current_exe().map_err(err)?);
    c.args(args).creation_flags(NO_WINDOW);
    Ok(c)
}

/// Starts, replaces and ends players until they match `want`, a list of monitor ids and what each should show.
pub fn sync(app: &AppHandle, want: Vec<(String, Spec)>) -> Res<()> {
    let state = app.state::<Videos>();
    {
        let mut all = state.all.lock();
        let gone: Vec<_> = all.1.iter().filter(|(k, p)| !want.iter().any(|(m, s)| m == *k && *s == p.spec)).map(|(k, _)| k.clone()).collect();
        for p in gone.iter().filter_map(|k| all.1.remove(k)) {
            p.end();
        }
        for (m, spec) in want {
            if all.1.contains_key(&m) {
                continue;
            }
            let what = serde_json::to_string(&spec).map_err(err)?;
            let mut c = itself(&["--video-wallpaper", &what])?;
            let mut child = c.stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().map_err(err)?;
            let (Some(talk), Some(hear)) = (child.stdin.take(), child.stdout.take()) else { return Err("The video could not be started.".into()) };
            all.0 += 1;
            let (serial, seen) = (all.0, Arc::new(Mutex::new(Seen::default())));
            let (app, key, note) = (app.clone(), m.clone(), seen.clone());
            std::thread::spawn(move || {
                for line in BufReader::new(hear).lines().map_while(Result::ok) {
                    match line.split_once(' ').unwrap_or((&line, "")) {
                        ("ready", _) => note.lock().ready = true,
                        ("frames", n) => note.lock().frames = n.parse().unwrap_or(0),
                        ("problem", p) => note.lock().problem = Some(p.into()),
                        _ => {}
                    }
                }
                ended(&app, &key, serial);
            });
            all.1.insert(m, Player { serial, spec, child, talk, paused: false, seen });
        }
    }
    pace(app);
    Ok(())
}

/// A player stopped without being asked to: Explorer restarted, the display driver did, or the video cannot be shown.
fn ended(app: &AppHandle, monitor: &str, serial: u64) {
    let state = app.state::<Videos>();
    let mut p = {
        let mut all = state.all.lock();
        if all.1.get(monitor).is_none_or(|p| p.serial != serial) {
            return;
        }
        all.1.remove(monitor).unwrap()
    };
    let code = p.child.wait().ok().and_then(|s| s.code());
    let problem = p.seen.lock().problem.clone();
    eprintln!("[video] ended with {code:?}: {}", problem.as_deref().unwrap_or("no reason given"));
    let again = {
        let mut f = state.falls.lock();
        f.retain(|t| t.elapsed() < Duration::from_secs(600));
        f.push(Instant::now());
        f.len() <= 5
    };
    if code != Some(CANNOT_PLAY) && again {
        std::thread::sleep(Duration::from_secs(3));
        return crate::wallpaper::apply_async(app);
    }
    let _ = app.emit("problem", format!("The video wallpaper stopped, so its picture shows instead. {}", problem.unwrap_or_default()).trim());
}

/// Pauses players on displays where a window hides the desktop, and always in games.
pub fn pace(app: &AppHandle) {
    let cover = app.state::<Store>().flag("/performance/pauseWhenCovered");
    let s = crate::shell::shell_state();
    for (m, p) in app.state::<Videos>().all.lock().1.iter_mut() {
        let pause = s.fullscreen.as_deref() == Some(m) || (cover && s.covered.contains(m));
        if pause != p.paused && writeln!(p.talk, "{}", if pause { "pause" } else { "play" }).is_ok() {
            p.paused = pause;
        }
    }
}

/// Ends any player of this file, so the file can be deleted.
pub fn let_go(app: &AppHandle, file: &Path) {
    let mut all = app.state::<Videos>().inner().all.lock();
    let of: Vec<_> = all.1.iter().filter(|(_, p)| Path::new(&p.spec.file) == file).map(|(k, _)| k.clone()).collect();
    of.iter().filter_map(|k| all.1.remove(k)).for_each(Player::end);
}
pub fn close_all(app: &AppHandle) {
    let all = std::mem::take(&mut app.state::<Videos>().inner().all.lock().1);
    all.into_values().for_each(Player::end);
}

/// Saves a picture from the video. Failing here means Windows cannot play it.
pub fn poster(video: &Path, out: &Path) -> Res<()> {
    let (v, o) = (video.to_string_lossy(), out.to_string_lossy());
    let mut c = itself(&["--video-poster", &v, &o])?.stdin(Stdio::null()).stdout(Stdio::piped()).spawn().map_err(err)?;
    let until = Instant::now() + Duration::from_secs(40);
    let code = loop {
        match c.try_wait().map_err(err)? {
            Some(s) => break s.code(),
            None if Instant::now() > until => {
                let _ = c.kill();
                let _ = c.wait();
                return Err("Windows took too long to open that video.".into());
            }
            None => std::thread::sleep(Duration::from_millis(60)),
        }
    };
    if code == Some(0) && out.is_file() {
        return Ok(());
    }
    let said = c.stdout.take().map(|s| BufReader::new(s).lines().map_while(Result::ok).collect::<Vec<_>>()).unwrap_or_default();
    Err(said.iter().find_map(|l| l.strip_prefix("problem ")).unwrap_or("That video could not be opened.").into())
}

#[tauri::command]
pub fn video_state(state: State<Videos>) -> Value {
    let all = state.all.lock();
    all.1.iter().map(|(m, p)| {
        let s = p.seen.lock().clone();
        (m.clone(), serde_json::json!({ "file": p.spec.file, "paused": p.paused, "ready": s.ready, "frames": s.frames, "pid": p.child.id() }))
    }).collect::<serde_json::Map<_, _>>().into()
}

// The player ------------------------------------------------------------------------------------------------------

/// Runs as a player when started as one. Returns false in the real AURA.
pub fn playing() -> bool {
    let a: Vec<String> = std::env::args().collect();
    let result = match a.get(1).map(String::as_str) {
        Some("--video-wallpaper") => a.get(2).and_then(|s| serde_json::from_str(s).ok()).map(play),
        Some("--video-poster") => a.get(2).zip(a.get(3)).map(|(v, o)| picture(v, Path::new(o)).map_err(|e| (CANNOT_PLAY, e))),
        _ => return false,
    };
    std::process::exit(match result {
        Some(Ok(())) => 0,
        Some(Err((code, e))) => {
            say(&format!("problem {e}"));
            code
        }
        None => 1,
    })
}

fn say(line: &str) {
    let mut o = std::io::stdout();
    let _ = writeln!(o, "{line}").and_then(|_| o.flush());
}

#[implement(IMFMediaEngineNotify)]
struct Notify(Sender<(i32, usize)>);
impl IMFMediaEngineNotify_Impl for Notify_Impl {
    fn EventNotify(&self, event: u32, one: usize, _: u32) -> windows::core::Result<()> {
        let _ = self.0.send((event as i32, one));
        Ok(())
    }
}

struct Film {
    device: ID3D11Device,
    context: ID3D11DeviceContext,
    engine: IMFMediaEngine,
    events: Receiver<(i32, usize)>,
    size: (u32, u32),
}
impl Drop for Film {
    fn drop(&mut self) {
        unsafe {
            let _ = self.engine.Shutdown();
        }
    }
}

unsafe fn graphics() -> Res<(ID3D11Device, ID3D11DeviceContext)> {
    let mut last = String::new();
    for (kind, flags) in [
        (D3D_DRIVER_TYPE_HARDWARE, D3D11_CREATE_DEVICE_VIDEO_SUPPORT | D3D11_CREATE_DEVICE_BGRA_SUPPORT),
        (D3D_DRIVER_TYPE_HARDWARE, D3D11_CREATE_DEVICE_BGRA_SUPPORT),
        (D3D_DRIVER_TYPE_WARP, D3D11_CREATE_DEVICE_BGRA_SUPPORT),
    ] {
        let (mut d, mut c) = (None, None);
        match D3D11CreateDevice(None, kind, HMODULE::default(), flags, None, D3D11_SDK_VERSION, Some(&mut d), None, Some(&mut c)) {
            Ok(()) => return Ok((d.ok_or("no device")?, c.ok_or("no context")?)),
            Err(e) => last = err(e),
        }
    }
    Err(last)
}

impl Film {
    unsafe fn open(file: &str) -> Res<Self> {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        MFStartup(MF_VERSION, MFSTARTUP_FULL).map_err(err)?;
        let (device, context) = graphics()?;
        let _ = device.cast::<ID3D11Multithread>().map_err(err)?.SetMultithreadProtected(true);
        let (mut token, mut manager) = (0, None);
        MFCreateDXGIDeviceManager(&mut token, &mut manager).map_err(err)?;
        let manager = manager.ok_or("no device manager")?;
        manager.ResetDevice(&device, token).map_err(err)?;
        let (tx, events) = channel();
        let notify: IMFMediaEngineNotify = Notify(tx).into();
        let mut set = None;
        MFCreateAttributes(&mut set, 3).map_err(err)?;
        let set = set.ok_or("no attributes")?;
        set.SetUnknown(&MF_MEDIA_ENGINE_CALLBACK, &notify).map_err(err)?;
        set.SetUnknown(&MF_MEDIA_ENGINE_DXGI_MANAGER, &manager).map_err(err)?;
        set.SetUINT32(&MF_MEDIA_ENGINE_VIDEO_OUTPUT_FORMAT, DXGI_FORMAT_B8G8R8A8_UNORM.0 as u32).map_err(err)?;
        let factory: IMFMediaEngineClassFactory = CoCreateInstance(&CLSID_MFMediaEngineClassFactory, None, CLSCTX_ALL).map_err(err)?;
        let engine = factory.CreateInstance(MF_MEDIA_ENGINE_FORCEMUTE.0 as u32, &set).map_err(err)?;
        let mut film = Film { device, context, engine, events, size: (0, 0) };
        let e = &film.engine;
        e.SetMuted(true).map_err(err)?;
        e.SetLoop(true).map_err(err)?;
        e.SetSource(&BSTR::from(file)).map_err(err)?;
        film.until(MF_MEDIA_ENGINE_EVENT_LOADEDDATA, 30)?;
        if !film.engine.HasVideo().as_bool() {
            return Err("That file has no picture in it.".into());
        }
        let (mut w, mut h) = (0, 0);
        film.engine.GetNativeVideoSize(Some(&mut w), Some(&mut h)).map_err(err)?;
        film.size = (w, h);
        Ok(film)
    }

    /// Waits for an event of the engine.
    fn until(&self, what: MF_MEDIA_ENGINE_EVENT, seconds: u64) -> Res<()> {
        let end = Instant::now() + Duration::from_secs(seconds);
        loop {
            let left = end.saturating_duration_since(Instant::now());
            match self.events.recv_timeout(left) {
                Err(_) => return Err("Windows took too long to open that video.".into()),
                Ok((e, _)) if e == what.0 => return Ok(()),
                Ok((e, _)) if e == MF_MEDIA_ENGINE_EVENT_ERROR.0 => return Err(self.trouble()),
                _ => {}
            }
        }
    }

    fn trouble(&self) -> String {
        let code = unsafe { self.engine.GetError().map(|e| e.GetErrorCode() as i32).unwrap_or(0) };
        match MF_MEDIA_ENGINE_ERR(code) {
            MF_MEDIA_ENGINE_ERR_SRC_NOT_SUPPORTED => "Windows has no decoder for that video. An MP4 with H.264 always works.".into(),
            MF_MEDIA_ENGINE_ERR_DECODE => "That video is damaged.".into(),
            _ => "Windows could not play that video.".into(),
        }
    }

    unsafe fn draw(&self, onto: &ID3D11Texture2D, part: [f32; 4], w: i32, h: i32) -> Res<()> {
        let from = MFVideoNormalizedRect { left: part[0], top: part[1], right: part[2], bottom: part[3] };
        let to = RECT { left: 0, top: 0, right: w, bottom: h };
        self.engine.TransferVideoFrame(onto, Some(&from), &to, Some(&MFARGB { rgbAlpha: 255, ..Default::default() })).map_err(err)
    }

    /// The time of the newest frame. Repeats until there is another.
    unsafe fn tick(&self) -> Option<i64> {
        self.engine.OnVideoStreamTick().ok().filter(|t| *t >= 0)
    }
}

/// Writes one frame, a little way in because many videos open on black.
fn picture(video: &str, out: &Path) -> Res<()> {
    unsafe {
        let film = Film::open(video)?;
        let (w, h) = film.size;
        if w < 320 || h < 180 {
            return Err(format!("That video is too small for a wallpaper ({w} by {h})."));
        }
        // The engine only finishes a jump while it is playing.
        let length = film.engine.GetDuration();
        let want = if length.is_finite() { (length * 0.1).min(2.0) } else { 0.0 };
        film.engine.SetCurrentTime(want).map_err(err)?;
        film.engine.Play().map_err(err)?;
        let mut d = D3D11_TEXTURE2D_DESC {
            Width: w, Height: h, MipLevels: 1, ArraySize: 1,
            Format: DXGI_FORMAT_B8G8R8A8_UNORM,
            SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 },
            Usage: D3D11_USAGE_DEFAULT,
            BindFlags: D3D11_BIND_RENDER_TARGET.0 as u32,
            ..Default::default()
        };
        let (mut front, mut copy) = (None, None);
        film.device.CreateTexture2D(&d, None, Some(&mut front)).map_err(err)?;
        (d.Usage, d.BindFlags, d.CPUAccessFlags) = (D3D11_USAGE_STAGING, 0, D3D11_CPU_ACCESS_READ.0 as u32);
        film.device.CreateTexture2D(&d, None, Some(&mut copy)).map_err(err)?;
        let (front, copy) = (front.ok_or("no texture")?, copy.ok_or("no texture")?);
        let start = Instant::now();
        // Frames are stamped in units of 100 nanoseconds. Any frame is better than none.
        while film.tick().is_none_or(|t| (t as f64) < want * 9e6 && start.elapsed() < Duration::from_secs(4)) {
            if start.elapsed() > Duration::from_secs(10) {
                return Err("Windows could not show a picture from that video.".into());
            }
            std::thread::sleep(Duration::from_millis(5));
        }
        film.draw(&front, [0.0, 0.0, 1.0, 1.0], w as i32, h as i32)?;
        film.context.CopyResource(&copy, &front);
        let mut map = D3D11_MAPPED_SUBRESOURCE::default();
        film.context.Map(&copy, 0, D3D11_MAP_READ, 0, Some(&mut map)).map_err(err)?;
        let img = image::RgbImage::from_fn(w, h, |x, y| {
            let p = (map.pData as *const u8).add(y as usize * map.RowPitch as usize + x as usize * 4);
            image::Rgb([*p.add(2), *p.add(1), *p])
        });
        film.context.Unmap(&copy, 0);
        let f = std::io::BufWriter::new(std::fs::File::create(out).map_err(err)?);
        image::codecs::jpeg::JpegEncoder::new_with_quality(f, 93).encode_image(&img).map_err(err)
    }
}

unsafe extern "system" fn on_message(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    match msg {
        WM_DESTROY => {
            PostQuitMessage(0);
            LRESULT(0)
        }
        // The mouse belongs to the icons in front.
        WM_NCHITTEST => LRESULT(HTTRANSPARENT as isize),
        WM_ERASEBKGND => LRESULT(1),
        _ => DefWindowProcW(hwnd, msg, wp, lp),
    }
}

unsafe fn find(parent: Option<HWND>, after: Option<HWND>, class: &str) -> Option<HWND> {
    let c = wide(class);
    FindWindowExW(parent, after, PCWSTR(c.as_ptr()), None).ok().filter(|h| !h.is_invalid())
}

/// Where a window has to live to be over the wallpaper and under the icons: its parent, and the icons when they share it.
unsafe fn nest() -> Res<(HWND, Option<HWND>)> {
    let progman = find(None, None, "Progman").ok_or("The desktop was not found.")?;
    // Asks Explorer to split the wallpaper from the icons. Wallpaper programs have relied on it since Windows 8.
    SendMessageTimeoutW(progman, 0x052C, WPARAM(0xD), LPARAM(1), SMTO_NORMAL, 1000, None);
    if let Some(icons) = find(Some(progman), None, "SHELLDLL_DefView") {
        // Windows 11 24H2 and later keep both inside Progman, which then has no picture of its own.
        if GetWindowLongPtrW(progman, GWL_EXSTYLE) as u32 & WS_EX_NOREDIRECTIONBITMAP.0 != 0 {
            return Ok((progman, Some(icons)));
        }
        return Err("Windows keeps its icons and wallpaper in one piece here.".into());
    }
    let mut w = None;
    while let Some(next) = find(None, w, "WorkerW") {
        if find(Some(next), None, "SHELLDLL_DefView").is_some() {
            return find(None, Some(next), "WorkerW").map(|p| (p, None)).ok_or("The layer behind the icons was not found.".into());
        }
        w = Some(next);
    }
    Err("The desktop icons were not found.".into())
}

/// True when `icons` is in front of `hwnd` and nothing of the desktop's own is between them.
unsafe fn well_placed(hwnd: HWND, parent: HWND, icons: Option<HWND>) -> bool {
    if GetAncestor(hwnd, GA_PARENT) != parent {
        return false;
    }
    let Some(icons) = icons else { return true };
    let mut at = GetWindow(icons, GW_HWNDNEXT).ok();
    while let Some(h) = at {
        if h == hwnd {
            return true;
        }
        let mut c = [0u16; 32];
        let n = GetClassNameW(h, &mut c) as usize;
        if String::from_utf16_lossy(&c[..n]) == "WorkerW" {
            return false;
        }
        at = GetWindow(h, GW_HWNDNEXT).ok();
    }
    false
}

unsafe fn place(hwnd: HWND, s: &Spec) -> Res<(HWND, Option<HWND>)> {
    let (parent, icons) = nest()?;
    SetWindowLongPtrW(hwnd, GWL_STYLE, (WS_CHILD | WS_DISABLED).0 as isize);
    SetParent(hwnd, Some(parent)).map_err(err)?;
    let mut at = [POINT { x: s.x, y: s.y }];
    MapWindowPoints(None, Some(parent), &mut at);
    SetWindowPos(hwnd, Some(icons.unwrap_or(HWND_TOP)), at[0].x, at[0].y, s.w, s.h, SWP_NOACTIVATE | SWP_FRAMECHANGED).map_err(err)?;
    // Never shown unless it is certain to be behind the icons.
    if !well_placed(hwnd, parent, icons) {
        return Err("The video could not be put behind the icons.".into());
    }
    Ok((parent, icons))
}

fn play(s: Spec) -> Result<(), (i32, String)> {
    let (tx, orders) = channel::<String>();
    std::thread::spawn(move || {
        for l in std::io::stdin().lock().lines().map_while(Result::ok) {
            let _ = tx.send(l);
        }
        // AURA is gone, however that happened.
        std::process::exit(0);
    });
    unsafe {
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        let film = Film::open(&s.file).map_err(|e| (CANNOT_PLAY, e))?;
        perform(&film, &s, &orders)
    }
}

unsafe fn perform(film: &Film, s: &Spec, orders: &Receiver<String>) -> Result<(), (i32, String)> {
    let lost = |e: windows::core::Error| (1, err(e));
    let class = wide("AuraVideoWallpaper");
    RegisterClassW(&WNDCLASSW { lpfnWndProc: Some(on_message), lpszClassName: PCWSTR(class.as_ptr()), ..Default::default() });
    let style = WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW;
    let hwnd = CreateWindowExW(style, PCWSTR(class.as_ptr()), None, WS_POPUP | WS_DISABLED, s.x, s.y, s.w, s.h, None, None, None, None).map_err(lost)?;
    SetLayeredWindowAttributes(hwnd, COLORREF(0), 255, LWA_ALPHA).map_err(lost)?;

    let factory: IDXGIFactory2 = film.device.cast::<IDXGIDevice>().and_then(|d| d.GetAdapter()).and_then(|a| a.GetParent()).map_err(lost)?;
    let desc = DXGI_SWAP_CHAIN_DESC1 {
        Width: s.w as u32,
        Height: s.h as u32,
        Format: DXGI_FORMAT_B8G8R8A8_UNORM,
        SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 },
        BufferUsage: DXGI_USAGE_RENDER_TARGET_OUTPUT,
        BufferCount: 2,
        SwapEffect: DXGI_SWAP_EFFECT_FLIP_SEQUENTIAL,
        AlphaMode: DXGI_ALPHA_MODE_IGNORE,
        ..Default::default()
    };
    let chain = factory.CreateSwapChainForHwnd(&film.device, hwnd, &desc, None, None).map_err(lost)?;
    let _ = factory.MakeWindowAssociation(hwnd, DXGI_MWA_NO_WINDOW_CHANGES | DXGI_MWA_NO_ALT_ENTER);

    // Unseen tests have no desktop to sit on, so there the window stays hidden.
    let mut home: Option<(HWND, Option<HWND>)> = None;
    let (mut last, mut frames, mut paused) = (-1i64, 0u64, false);
    let (mut checked, mut told) = (Instant::now(), Instant::now());
    film.engine.Play().map_err(lost)?;
    loop {
        let mut m = MSG::default();
        while PeekMessageW(&mut m, None, 0, 0, PM_REMOVE).as_bool() {
            if m.message == WM_QUIT {
                return Err((4, "The desktop was restarted.".into()));
            }
            DispatchMessageW(&m);
        }
        while let Ok(o) = orders.try_recv() {
            paused = o == "pause";
            let _ = if paused { film.engine.Pause() } else { film.engine.Play() };
        }
        while let Ok((e, _)) = film.events.try_recv() {
            if e == MF_MEDIA_ENGINE_EVENT_ERROR.0 {
                return Err((if frames == 0 { CANNOT_PLAY } else { 1 }, film.trouble()));
            }
        }
        if let Some((parent, icons)) = home.filter(|_| checked.elapsed() > Duration::from_secs(3)) {
            checked = Instant::now();
            if !well_placed(hwnd, parent, icons) {
                // Explorer moved its own layers about.
                home = Some(place(hwnd, s).map_err(|e| (1, e))?);
            }
        }
        if cfg!(debug_assertions) && told.elapsed() > Duration::from_millis(400) {
            told = Instant::now();
            say(&format!("frames {frames}"));
        }
        if paused && frames > 0 {
            MsgWaitForMultipleObjects(None, false, 150, QS_ALLINPUT);
            continue;
        }
        let Some(t) = film.tick().filter(|t| *t != last) else {
            std::thread::sleep(Duration::from_millis(5));
            continue;
        };
        last = t;
        let back: ID3D11Texture2D = chain.GetBuffer(0).map_err(lost)?;
        film.draw(&back, s.part, s.w, s.h).map_err(|e| (1, e))?;
        drop(back);
        let shown = chain.Present(1, DXGI_PRESENT(0));
        shown.ok().map_err(lost)?;
        if shown == DXGI_STATUS_OCCLUDED && !system::testing() {
            std::thread::sleep(Duration::from_millis(200)); // The display is off or locked.
        }
        frames += 1;
        if frames == 1 {
            if !system::testing() {
                home = Some(place(hwnd, s).map_err(|e| (CANNOT_PLACE, e))?);
                let _ = ShowWindow(hwnd, SW_SHOWNA);
            }
            say("ready");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn screen() -> Monitor {
        Monitor { key: "k".into(), id: "m".into(), name: "Main".into(), x: 100, y: 0, w: 1920, h: 1080, work: [0; 4], scale: 1.0, primary: true }
    }

    #[test]
    fn a_video_covers_or_fits_like_its_picture() {
        let f = Path::new("v.mp4");
        assert_eq!(spec(&screen(), f, (1280, 720), &json!({"fit": "fill"})).part, [0.0, 0.0, 1.0, 1.0]);
        // Twice as wide as the screen: half of it shows, from the middle.
        let s = spec(&screen(), f, (3840, 1080), &json!({"fit": "fill"}));
        assert_eq!((s.part, s.w), ([0.25, 0.0, 0.75, 1.0], 1920));
        let left = spec(&screen(), f, (3840, 1080), &json!({"fit": "crop", "focusX": 0.0}));
        assert_eq!(left.part, [0.0, 0.0, 0.5, 1.0]);
        let zoomed = spec(&screen(), f, (1920, 1080), &json!({"fit": "crop", "zoom": 2.0}));
        assert_eq!(zoomed.part, [0.25, 0.25, 0.75, 0.75]);
        // A square shown whole stands in the middle of the screen, which begins at 100.
        let whole = spec(&screen(), f, (500, 500), &json!({"fit": "fit"}));
        assert_eq!((whole.x, whole.y, whole.w, whole.h), (100 + 420, 0, 1080, 1080));
    }

    #[test]
    fn videos_are_known_by_their_ending() {
        assert!(is_video(Path::new(r"C:\a\Rain.MP4")) && is_video(Path::new("a.webm")));
        assert!(!is_video(Path::new("a.jpg")) && !is_video(Path::new("mp4")));
    }
}
