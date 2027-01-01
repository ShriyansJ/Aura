//! Screen recording: Windows' own capture and its hardware video encoder, written straight to an MP4. Windows draws
//! nothing extra and no frames leave the graphics card, so a game being recorded loses very little.

use crate::monitors;
use crate::store::{Res, Store};
use crate::system::hands_off;
use parking_lot::Mutex;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State};
use windows::core::{factory, Interface, HSTRING, PCWSTR};
use windows::Foundation::TypedEventHandler;
use windows::Graphics::Capture::*;
use windows::Graphics::DirectX::Direct3D11::IDirect3DDevice;
use windows::Graphics::DirectX::DirectXPixelFormat;
use windows::Security::Authorization::AppCapabilityAccess::AppCapabilityAccessStatus;
use windows::Win32::Foundation::{HMODULE, POINT};
use windows::Win32::Graphics::Direct3D::D3D_DRIVER_TYPE_HARDWARE;
use windows::Win32::Graphics::Direct3D11::*;
use windows::Win32::Graphics::Dxgi::Common::{DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_SAMPLE_DESC};
use windows::Win32::Graphics::Dxgi::IDXGIDevice;
use windows::Win32::Graphics::Gdi::{MonitorFromPoint, MONITOR_DEFAULTTONEAREST};
use windows::Win32::Media::Audio::*;
use windows::Win32::Media::MediaFoundation::*;
use windows::Win32::System::Com::*;
use windows::Win32::System::Performance::{QueryPerformanceCounter, QueryPerformanceFrequency};
use windows::Win32::System::WinRT::Direct3D11::{CreateDirect3D11DeviceFromDXGIDevice, IDirect3DDxgiInterfaceAccess};
use windows::Win32::System::WinRT::Graphics::Capture::IGraphicsCaptureItemInterop;
use windows::Win32::UI::Shell::{FOLDERID_Videos, SHGetKnownFolderPath, KF_FLAG_DEFAULT};

type W<T> = windows::core::Result<T>;
const RATE: u64 = 48_000;
/// Times in Media Foundation are counted in ten-millionths of a second.
const SECOND: f64 = 1e7;

#[derive(Serialize, Clone, PartialEq, Debug)]
pub struct View {
    /// `off`, `starting`, `recording` or `saving`.
    state: &'static str,
    since: i64,
    display: String,
}
const IDLE: View = View { state: "off", since: 0, display: String::new() };

pub struct Recorder {
    view: Mutex<View>,
    stop: Mutex<Option<Arc<AtomicBool>>>,
}
impl Default for Recorder {
    fn default() -> Self {
        Recorder { view: Mutex::new(IDLE), stop: Mutex::new(None) }
    }
}

struct Plan {
    file: PathBuf,
    /// A point on the display to record. `None` draws a test picture instead.
    at: Option<(i32, i32)>,
    size: (u32, u32),
    fps: u32,
    /// Bits for each pixel drawn, which decides the quality.
    detail: f64,
    cursor: bool,
    sound: bool,
    mic: bool,
}

fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}

fn videos() -> Option<PathBuf> {
    unsafe {
        let p = SHGetKnownFolderPath(&FOLDERID_Videos, KF_FLAG_DEFAULT, None).ok()?;
        let s = p.to_string().ok();
        CoTaskMemFree(Some(p.0 as *const _));
        s.map(PathBuf::from)
    }
}
fn folder(store: &Store) -> Res<PathBuf> {
    let home = || if crate::system::testing() { None } else { videos() };
    store.get("/recording/folder").as_str().map(PathBuf::from).or_else(home).ok_or("Choose a folder for recordings first.".into())
}
fn room(p: &Path) -> u64 {
    let (w, mut free) = (monitors::wide(&p.to_string_lossy()), 0);
    let ok = unsafe { windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW(PCWSTR(w.as_ptr()), Some(&mut free), None, None) };
    if ok.is_ok() { free } else { u64::MAX }
}

impl Recorder {
    fn show(&self, app: &AppHandle, v: View) {
        *self.view.lock() = v.clone();
        let _ = app.emit("record:changed", v);
    }
    /// Ends the recording and waits for the file to be finished.
    pub fn finish(&self) {
        if let Some(s) = self.stop.lock().take() {
            s.store(true, Ordering::Relaxed);
        }
        let t = Instant::now();
        while self.view.lock().state != "off" && t.elapsed() < Duration::from_secs(8) {
            std::thread::sleep(Duration::from_millis(40));
        }
    }
}

#[tauri::command]
pub fn record_state(r: State<Recorder>) -> View {
    r.view.lock().clone()
}
#[tauri::command(async)]
pub fn record_folder(store: State<Store>) -> Res<String> {
    Ok(folder(&store)?.to_string_lossy().into())
}

#[tauri::command(async)]
pub fn record_start(app: AppHandle, store: State<Store>, r: State<Recorder>, monitor: Option<String>, name: String) -> Res<()> {
    let all = monitors::all();
    let m = all.iter().find(|m| Some(&m.id) == monitor.as_ref()).or(all.iter().find(|m| m.primary)).ok_or("No display was found.")?;
    let dir = folder(&store)?;
    std::fs::create_dir_all(&dir).map_err(|_| "That folder cannot be written to. Choose another one for recordings.".to_string())?;
    if room(&dir) < 1 << 30 {
        return Err("Less than 1 GB is free on that drive, which is not enough to record.".into());
    }
    // The page words the name, since it knows the language and the local time.
    let clean: String = name.chars().filter(|c| !r#"\/:*?"<>|"#.contains(*c) && !c.is_control()).take(80).collect();
    let file = (1..).map(|i| dir.join(if i == 1 { format!("{clean}.mp4") } else { format!("{clean} ({i}).mp4") })).find(|p| !p.exists()).ok_or("no name")?;
    let c = store.get("/recording");
    let test = hands_off("recording a test picture");
    let plan = Plan {
        at: (!test).then_some((m.x + 1, m.y + 1)),
        size: (m.w as u32, m.h as u32),
        fps: c["fps"].as_u64().unwrap_or(60).clamp(10, 120) as u32,
        detail: match c["quality"].as_str() {
            Some("small") => 0.05,
            Some("best") => 0.2,
            _ => 0.1,
        },
        cursor: c["cursor"] != false,
        sound: c["sound"] != false && !test,
        mic: c["mic"] == true && !test,
        file: file.clone(),
    };
    let stop = Arc::new(AtomicBool::new(false));
    {
        let mut s = r.stop.lock();
        if s.is_some() || r.view.lock().state != "off" {
            return Err("Already recording.".into());
        }
        *s = Some(stop.clone());
    }
    let display = m.name.clone();
    r.show(&app, View { state: "starting", since: 0, display: display.clone() });
    std::thread::spawn(move || {
        let r = app.state::<Recorder>();
        let out = unsafe {
            let com = CoInitializeEx(None, COINIT_MULTITHREADED).is_ok();
            let out = capture(&plan, &stop, || r.show(&app, View { state: "recording", since: now(), display: display.clone() }), || r.show(&app, View { state: "saving", since: 0, display: display.clone() }));
            if com {
                CoUninitialize();
            }
            out
        };
        *r.stop.lock() = None;
        match out {
            Ok(seconds) => {
                let size = std::fs::metadata(&plan.file).map_or(0, |m| m.len());
                let id = monitors::hash(&plan.file.to_string_lossy());
                let _ = app.state::<Store>().put_record("recording", &id, &json!({ "path": plan.file.to_string_lossy(), "at": now(), "seconds": seconds, "size": size }));
                let _ = app.emit("records:changed", "recording");
            }
            Err(e) => {
                // Whatever was written cannot be played without its ending.
                let _ = std::fs::remove_file(&plan.file);
                let _ = app.emit("problem", format!("The recording stopped: {}", e.message()));
            }
        }
        r.show(&app, IDLE);
    });
    Ok(())
}

#[tauri::command]
pub fn record_stop(r: State<Recorder>) {
    if let Some(s) = r.stop.lock().take() {
        s.store(true, Ordering::Relaxed);
    }
}

/// Recordings that still exist, newest first. Forgetting one leaves the file.
#[tauri::command(async)]
pub fn record_list(store: State<Store>) -> Res<Vec<Value>> {
    let mut all: Vec<Value> = store.records("recording")?.into_iter().filter(|r| r["path"].as_str().is_some_and(|p| Path::new(p).exists())).collect();
    all.sort_by_key(|r| std::cmp::Reverse(r["at"].as_i64()));
    all.truncate(24);
    Ok(all)
}

// Sound -----------------------------------------------------------------------------------------------------

/// One source of sound: what the speakers play, or the microphone.
struct Tap {
    client: IAudioClient,
    capture: IAudioCaptureClient,
    /// Left and right, from frame `written` on.
    buf: VecDeque<[i16; 2]>,
}
fn stereo() -> WAVEFORMATEX {
    WAVEFORMATEX { wFormatTag: WAVE_FORMAT_PCM as u16, nChannels: 2, nSamplesPerSec: RATE as u32, nAvgBytesPerSec: RATE as u32 * 4, nBlockAlign: 4, wBitsPerSample: 16, cbSize: 0 }
}
impl Tap {
    unsafe fn open(loopback: bool) -> W<Tap> {
        let e: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        let d = e.GetDefaultAudioEndpoint(if loopback { eRender } else { eCapture }, eConsole)?;
        let client: IAudioClient = d.Activate(CLSCTX_ALL, None)?;
        let flags = AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY | if loopback { AUDCLNT_STREAMFLAGS_LOOPBACK } else { 0 };
        client.Initialize(AUDCLNT_SHAREMODE_SHARED, flags, 5_000_000, 0, &stereo(), None)?;
        let capture = client.GetService()?;
        client.Start()?;
        Ok(Tap { client, capture, buf: VecDeque::new() })
    }
    /// Takes what has arrived. Nothing arrives while everything is silent, so each piece is placed by its own time.
    unsafe fn drain(&mut self, start: i64, written: u64) -> W<()> {
        while self.capture.GetNextPacketSize()? > 0 {
            let (mut p, mut n, mut flags, mut at) = (std::ptr::null_mut(), 0, 0, 0u64);
            self.capture.GetBuffer(&mut p, &mut n, &mut flags, None, Some(&mut at))?;
            let data = (flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 == 0 && !p.is_null()).then(|| std::slice::from_raw_parts(p as *const [i16; 2], n as usize));
            place(&mut self.buf, frames(at as i64 - start), written, data, n as usize);
            self.capture.ReleaseBuffer(n)?;
        }
        Ok(())
    }
}
impl Drop for Tap {
    fn drop(&mut self) {
        unsafe {
            let _ = self.client.Stop();
        }
    }
}
fn frames(t: i64) -> i64 {
    (t as i128 * RATE as i128 / SECOND as i128) as i64
}
/// Adds sound that belongs at frame `at` to a buffer that begins at `written`, filling any gap with silence.
fn place(buf: &mut VecDeque<[i16; 2]>, at: i64, written: u64, data: Option<&[[i16; 2]]>, n: usize) {
    let end = written as i64 + buf.len() as i64;
    let gap = at - end;
    // Small differences are only jitter between two clocks.
    if gap > RATE as i64 / 50 {
        buf.extend(std::iter::repeat_n([0; 2], gap.min(RATE as i64 * 2) as usize));
    }
    let late = if gap < -(RATE as i64 / 10) { (-gap) as usize } else { 0 }.min(n);
    match data {
        Some(d) => buf.extend(&d[late..]),
        None => buf.extend(std::iter::repeat_n([0; 2], n - late)),
    }
}
fn mix(taps: &mut [&mut VecDeque<[i16; 2]>], n: usize) -> Vec<[i16; 2]> {
    let mut out = vec![[0i32; 2]; n];
    for b in taps.iter_mut() {
        let have = b.len().min(n);
        for (o, s) in out.iter_mut().zip(b.drain(..have)) {
            o[0] += s[0] as i32;
            o[1] += s[1] as i32;
        }
    }
    out.into_iter().map(|s| s.map(|v| v.clamp(-32768, 32767) as i16)).collect()
}

// Picture ---------------------------------------------------------------------------------------------------

unsafe fn ticks() -> i64 {
    let (mut c, mut f) = (0, 0);
    let _ = QueryPerformanceCounter(&mut c);
    let _ = QueryPerformanceFrequency(&mut f);
    (c as i128 * SECOND as i128 / f.max(1) as i128) as i64
}

struct Screen {
    pool: Direct3D11CaptureFramePool,
    session: GraphicsCaptureSession,
    gone: Arc<AtomicBool>,
}
impl Drop for Screen {
    fn drop(&mut self) {
        let _ = self.session.Close();
        let _ = self.pool.Close();
    }
}
impl Screen {
    unsafe fn open(device: &ID3D11Device, at: (i32, i32), cursor: bool) -> W<(Screen, (u32, u32))> {
        let d: IDirect3DDevice = CreateDirect3D11DeviceFromDXGIDevice(&device.cast::<IDXGIDevice>()?)?.cast()?;
        let h = MonitorFromPoint(POINT { x: at.0, y: at.1 }, MONITOR_DEFAULTTONEAREST);
        let item: GraphicsCaptureItem = factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>()?.CreateForMonitor(h)?;
        let size = item.Size()?;
        let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(&d, DirectXPixelFormat::B8G8R8A8UIntNormalized, 3, size)?;
        let session = pool.CreateCaptureSession(&item)?;
        let _ = session.SetIsCursorCaptureEnabled(cursor);
        // Newer versions of Windows allow leaving out the yellow frame around the screen.
        let plain = GraphicsCaptureAccess::RequestAccessAsync(GraphicsCaptureAccessKind::Borderless).and_then(|o| o.join());
        if plain.is_ok_and(|a| a == AppCapabilityAccessStatus::Allowed) {
            let _ = session.SetIsBorderRequired(false);
        }
        let gone = Arc::new(AtomicBool::new(false));
        let g = gone.clone();
        item.Closed(&TypedEventHandler::new(move |_, _| {
            g.store(true, Ordering::Relaxed);
            Ok(())
        }))?;
        session.StartCapture()?;
        Ok((Screen { pool, session, gone }, (size.Width as u32, size.Height as u32)))
    }
    /// The newest picture, if the screen changed since last time.
    unsafe fn next(&self) -> Option<(Direct3D11CaptureFrame, ID3D11Texture2D)> {
        let mut last = None;
        while let Ok(f) = self.pool.TryGetNextFrame() {
            last = Some(f);
        }
        let f = last?;
        let t = f.Surface().ok()?.cast::<IDirect3DDxgiInterfaceAccess>().ok()?.GetInterface::<ID3D11Texture2D>().ok()?;
        Some((f, t))
    }
}

fn pair(a: u32, b: u32) -> u64 {
    (a as u64) << 32 | b as u64
}

struct Writer {
    sink: IMFSinkWriter,
    video: u32,
    audio: Option<u32>,
    samples: IMFVideoSampleAllocatorEx,
}
unsafe fn writer(p: &Plan, (w, h): (u32, u32), manager: &IMFDXGIDeviceManager, sound: bool) -> W<Writer> {
    let mut a = None;
    MFCreateAttributes(&mut a, 3)?;
    let a = a.ok_or(windows::core::Error::empty())?;
    a.SetUINT32(&MF_READWRITE_ENABLE_HARDWARE_TRANSFORMS, 1)?;
    a.SetUnknown(&MF_SINK_WRITER_D3D_MANAGER, manager)?;
    let sink = MFCreateSinkWriterFromURL(&HSTRING::from(p.file.as_os_str()), None, &a)?;

    let frame = |t: &IMFMediaType| -> W<()> {
        t.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)?;
        t.SetUINT64(&MF_MT_FRAME_SIZE, pair(w, h))?;
        t.SetUINT64(&MF_MT_FRAME_RATE, pair(p.fps, 1))?;
        t.SetUINT64(&MF_MT_PIXEL_ASPECT_RATIO, pair(1, 1))?;
        t.SetUINT32(&MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive.0 as u32)
    };
    let out = MFCreateMediaType()?;
    frame(&out)?;
    out.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_H264)?;
    out.SetUINT32(&MF_MT_AVG_BITRATE, (w as f64 * h as f64 * p.fps as f64 * p.detail).clamp(2e6, 120e6) as u32)?;
    out.SetUINT32(&MF_MT_MPEG2_PROFILE, eAVEncH264VProfile_High.0 as u32)?;
    let video = sink.AddStream(&out)?;
    let raw = MFCreateMediaType()?;
    frame(&raw)?;
    raw.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_ARGB32)?;
    sink.SetInputMediaType(video, &raw, None)?;

    let audio = if sound {
        let of = |kind, rate: u32| -> W<IMFMediaType> {
            let t = MFCreateMediaType()?;
            t.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Audio)?;
            t.SetGUID(&MF_MT_SUBTYPE, &kind)?;
            t.SetUINT32(&MF_MT_AUDIO_NUM_CHANNELS, 2)?;
            t.SetUINT32(&MF_MT_AUDIO_SAMPLES_PER_SECOND, RATE as u32)?;
            t.SetUINT32(&MF_MT_AUDIO_BITS_PER_SAMPLE, 16)?;
            t.SetUINT32(&MF_MT_AUDIO_AVG_BYTES_PER_SECOND, rate)?;
            Ok(t)
        };
        let i = sink.AddStream(&of(MFAudioFormat_AAC, 24_000)?)?;
        let pcm = of(MFAudioFormat_PCM, RATE as u32 * 4)?;
        pcm.SetUINT32(&MF_MT_AUDIO_BLOCK_ALIGNMENT, 4)?;
        sink.SetInputMediaType(i, &pcm, None)?;
        Some(i)
    } else {
        None
    };

    // Pictures are handed over on the graphics card and come back here once encoded.
    let mut made = std::ptr::null_mut();
    MFCreateVideoSampleAllocatorEx(&IMFVideoSampleAllocatorEx::IID, &mut made)?;
    let samples = IMFVideoSampleAllocatorEx::from_raw(made);
    samples.SetDirectXManager(manager)?;
    let mut a = None;
    MFCreateAttributes(&mut a, 2)?;
    let a = a.ok_or(windows::core::Error::empty())?;
    a.SetUINT32(&MF_SA_D3D11_BINDFLAGS, (D3D11_BIND_RENDER_TARGET.0 | D3D11_BIND_SHADER_RESOURCE.0) as u32)?;
    samples.InitializeSampleAllocatorEx(4, 16, &a, &raw)?;
    sink.BeginWriting()?;
    Ok(Writer { sink, video, audio, samples })
}
impl Writer {
    unsafe fn sound(&self, from: u64, data: &[[i16; 2]]) -> W<()> {
        let Some(i) = self.audio.filter(|_| !data.is_empty()) else { return Ok(()) };
        let n = size_of_val(data) as u32;
        let b = MFCreateMemoryBuffer(n)?;
        let mut p = std::ptr::null_mut();
        b.Lock(&mut p, None, None)?;
        std::ptr::copy_nonoverlapping(data.as_ptr() as *const u8, p, n as usize);
        b.Unlock()?;
        b.SetCurrentLength(n)?;
        let s = MFCreateSample()?;
        s.AddBuffer(&b)?;
        let time = |f: u64| (f as u128 * SECOND as u128 / RATE as u128) as i64;
        s.SetSampleTime(time(from))?;
        s.SetSampleDuration(time(from + data.len() as u64) - time(from))?;
        self.sink.WriteSample(i, &s)
    }
}

/// Records until `stop`. Returns the length in seconds.
unsafe fn capture(p: &Plan, stop: &AtomicBool, started: impl Fn(), saving: impl Fn()) -> W<f64> {
    MFStartup(MF_VERSION, MFSTARTUP_FULL)?;
    let r = (|| -> W<f64> {
        let (mut device, mut ctx) = (None, None);
        D3D11CreateDevice(None, D3D_DRIVER_TYPE_HARDWARE, HMODULE::default(), D3D11_CREATE_DEVICE_BGRA_SUPPORT | D3D11_CREATE_DEVICE_VIDEO_SUPPORT, None, D3D11_SDK_VERSION, Some(&mut device), None, Some(&mut ctx))?;
        let (device, ctx) = (device.ok_or(windows::core::Error::empty())?, ctx.ok_or(windows::core::Error::empty())?);
        let _ = device.cast::<ID3D11Multithread>()?.SetMultithreadProtected(true);
        let (mut token, mut manager) = (0, None);
        MFCreateDXGIDeviceManager(&mut token, &mut manager)?;
        let manager = manager.ok_or(windows::core::Error::empty())?;
        manager.ResetDevice(&device, token)?;

        let (screen, size) = match p.at {
            Some(at) => Screen::open(&device, at, p.cursor).map(|(s, z)| (Some(s), z))?,
            None => (None, p.size),
        };
        // Video needs even sides.
        let (w, h) = (size.0 & !1, size.1 & !1);
        let want = [p.sound, p.mic];
        // A PC without a microphone still records the rest.
        let mut taps: Vec<Tap> = (0..2).filter(|i| want[*i]).filter_map(|i| Tap::open(i == 0).ok()).collect();
        let out = writer(p, (w, h), &manager, want.contains(&true) || p.at.is_none())?;

        let desc = D3D11_TEXTURE2D_DESC { Width: w, Height: h, MipLevels: 1, ArraySize: 1, Format: DXGI_FORMAT_B8G8R8A8_UNORM, SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 }, Usage: D3D11_USAGE_DEFAULT, BindFlags: D3D11_BIND_SHADER_RESOURCE.0 as u32, ..Default::default() };
        let mut last = None;
        device.CreateTexture2D(&desc, None, Some(&mut last))?;
        let last = last.ok_or(windows::core::Error::empty())?;

        let start = ticks();
        let step = SECOND / p.fps as f64;
        let (mut tick, mut written, mut shown, mut any, mut checked) = (0u64, 0u64, -1i64, false, start);
        started();
        loop {
            let ending = stop.load(Ordering::Relaxed) || screen.as_ref().is_some_and(|s| s.gone.load(Ordering::Relaxed));
            let t = ticks() - start;

            let fresh = match &screen {
                Some(s) => match s.next() {
                    Some((frame, tex)) => {
                        // A display that changes resolution halfway keeps the size the recording began with.
                        let mut d = D3D11_TEXTURE2D_DESC::default();
                        tex.GetDesc(&mut d);
                        let area = D3D11_BOX { left: 0, top: 0, front: 0, right: d.Width.min(w), bottom: d.Height.min(h), back: 1 };
                        ctx.CopySubresourceRegion(&last, 0, 0, 0, 0, &tex, 0, Some(&area));
                        let _ = frame.Close();
                        true
                    }
                    None => false,
                },
                None => {
                    pattern(&ctx, &last, (w, h), tick);
                    true
                }
            };
            any |= fresh;
            // A still screen needs no new pictures, but one now and then keeps players happy.
            if any && (fresh || ending || t - shown > SECOND as i64 / 4) && t > shown {
                if let Ok(s) = out.samples.AllocateSample() {
                    let b: IMFDXGIBuffer = s.GetBufferByIndex(0)?.cast()?;
                    let mut raw = std::ptr::null_mut();
                    b.GetResource(&ID3D11Texture2D::IID, &mut raw)?;
                    let to = ID3D11Texture2D::from_raw(raw);
                    ctx.CopySubresourceRegion(&to, b.GetSubresourceIndex()?, 0, 0, 0, &last, 0, None);
                    let whole = s.GetBufferByIndex(0)?;
                    whole.SetCurrentLength(whole.GetMaxLength()?)?;
                    s.SetSampleTime(if shown < 0 { 0 } else { t })?;
                    s.SetSampleDuration(step as i64)?;
                    out.sink.WriteSample(out.video, &s)?;
                    shown = t;
                }
            }

            // Sound follows a little behind the clock, so late pieces still find their place.
            if out.audio.is_some() {
                for i in &mut taps {
                    // Unplugging the device ends its sound, not the recording.
                    let _ = i.drain(start, written);
                }
                let due = frames(if ending { t } else { t - SECOND as i64 / 8 }).max(0) as u64;
                if due > written {
                    let n = (due - written).min(RATE) as usize;
                    let data = mix(&mut taps.iter_mut().map(|t| &mut t.buf).collect::<Vec<_>>(), n);
                    out.sound(written, &data)?;
                    written += n as u64;
                }
            }
            if ending {
                break;
            }
            if ticks() - checked > 5 * SECOND as i64 {
                checked = ticks();
                if room(p.file.parent().unwrap_or(&p.file)) < 300 << 20 {
                    break;
                }
            }
            tick += 1;
            // Skips ahead after a stall instead of rushing to catch up.
            tick = tick.max(((ticks() - start) as f64 / step) as u64);
            let wait = (tick as f64 * step) as i64 - (ticks() - start);
            if wait > 0 {
                std::thread::sleep(Duration::from_nanos(wait as u64 * 100));
            }
        }
        let length = (ticks() - start) as f64 / SECOND;
        saving();
        drop(screen);
        drop(taps);
        out.sink.Finalize()?;
        let _ = out.samples.UninitializeSampleAllocator();
        Ok(length)
    })();
    let _ = MFShutdown();
    r
}

/// Moving bars, for tests that must not record what is on the screen.
unsafe fn pattern(ctx: &ID3D11DeviceContext, to: &ID3D11Texture2D, (w, h): (u32, u32), tick: u64) {
    let row: Vec<u32> = (0..w).map(|x| if (x as u64 + tick * 8) / 120 % 2 == 0 { 0xff_7b_4d_c8 } else { 0xff_20_16_3c }).collect();
    let all: Vec<u32> = row.iter().copied().cycle().take((w * h) as usize).collect();
    ctx.UpdateSubresource(to, 0, None, all.as_ptr() as *const _, w * 4, 0);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sound_lands_at_its_own_time() {
        let mut b = VecDeque::new();
        let s = vec![[7i16; 2]; 480];
        place(&mut b, 0, 0, Some(&s), 480);
        // A second of silence, in which nothing arrived.
        place(&mut b, 48_480, 0, Some(&s), 480);
        assert_eq!(b.len(), 48_960);
        assert_eq!((b[479], b[480], b[48_479], b[48_480]), ([7; 2], [0; 2], [0; 2], [7; 2]));
        // Jitter is ignored, and a device that reports silence adds silence.
        place(&mut b, 48_970, 0, None, 100);
        assert_eq!((b.len(), b[49_000]), (49_060, [0; 2]));
    }
    #[test]
    fn sources_are_added_without_wrapping() {
        let mut a: VecDeque<_> = vec![[30_000i16, 5]; 4].into();
        let mut b: VecDeque<_> = vec![[30_000i16, -9]; 2].into();
        assert_eq!(mix(&mut [&mut a, &mut b], 3), [[32767, -4], [32767, -4], [30_000, 5]]);
        assert_eq!((a.len(), b.len()), (1, 0));
    }

    fn run(at: Option<(i32, i32)>, name: &str, sound: bool) -> (PathBuf, f64) {
        let m = &monitors::all()[0];
        let file = std::env::current_dir().unwrap().join("target").join(name);
        let _ = std::fs::remove_file(&file);
        let p = Plan { file: file.clone(), at, size: (m.w as u32, m.h as u32), fps: 60, detail: 0.1, cursor: true, sound, mic: false };
        let stop = Arc::new(AtomicBool::new(false));
        let s = stop.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(2600));
            s.store(true, Ordering::Relaxed);
        });
        let n = unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            capture(&p, &stop, || {}, || {})
        };
        (file, n.unwrap())
    }

    #[test]
    #[ignore]
    fn records_a_test_picture() {
        let (f, n) = run(None, "pattern.mp4", false);
        println!("{} {n:.2} s, {} KB", f.display(), std::fs::metadata(&f).unwrap().len() >> 10);
    }

    /// The real screen and speakers for a second, in memory only: counts what arrives and keeps none of it. Gives up
    /// if Windows would show its frame around the screen.
    #[test]
    #[ignore]
    fn the_screen_and_speakers_answer() {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            let plain = GraphicsCaptureAccess::RequestAccessAsync(GraphicsCaptureAccessKind::Borderless).unwrap().join().unwrap();
            println!("without a frame: {plain:?}");
            if plain != AppCapabilityAccessStatus::Allowed {
                return;
            }
            let (mut device, mut ctx) = (None, None);
            D3D11CreateDevice(None, D3D_DRIVER_TYPE_HARDWARE, HMODULE::default(), D3D11_CREATE_DEVICE_BGRA_SUPPORT, None, D3D11_SDK_VERSION, Some(&mut device), None, Some(&mut ctx)).unwrap();
            let (device, ctx) = (device.unwrap(), ctx.unwrap());
            let m = &monitors::all()[0];
            let (s, size) = Screen::open(&device, (m.x + 1, m.y + 1), true).unwrap();
            assert_eq!(size, (m.w as u32, m.h as u32));
            let mut tap = Tap::open(true).unwrap();
            let (t, start, mut n, mut lit) = (Instant::now(), ticks(), 0, false);
            while t.elapsed() < Duration::from_millis(1200) {
                if let Some((f, tex)) = s.next() {
                    n += 1;
                    if !lit {
                        let d = D3D11_TEXTURE2D_DESC { Width: 64, Height: 1, MipLevels: 1, ArraySize: 1, Format: DXGI_FORMAT_B8G8R8A8_UNORM, SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 }, Usage: D3D11_USAGE_STAGING, CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32, ..Default::default() };
                        let mut small = None;
                        device.CreateTexture2D(&d, None, Some(&mut small)).unwrap();
                        let small = small.unwrap();
                        for y in (0..size.1).step_by(90) {
                            ctx.CopySubresourceRegion(&small, 0, 0, 0, 0, &tex, 0, Some(&D3D11_BOX { left: size.0 / 2, top: y, front: 0, right: size.0 / 2 + 64, bottom: y + 1, back: 1 }));
                            let mut map = D3D11_MAPPED_SUBRESOURCE::default();
                            ctx.Map(&small, 0, D3D11_MAP_READ, 0, Some(&mut map)).unwrap();
                            lit |= std::slice::from_raw_parts(map.pData as *const u32, 64).iter().any(|p| p & 0xff_ffff != 0);
                            ctx.Unmap(&small, 0);
                        }
                    }
                    let _ = f.Close();
                }
                tap.drain(start, 0).unwrap();
                std::thread::sleep(Duration::from_millis(8));
            }
            println!("{n} pictures, not blank: {lit}, {} ms of sound placed", tap.buf.len() / 48);
            assert!(n > 0 && lit);
        }
    }
}
