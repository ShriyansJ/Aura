//! Volume of everything: each program, the speakers and the microphone, and which device is used. Read only while
//! a page that shows it is open.

use crate::dock;
use crate::wallpaper::Com;
use crate::monitors::{unwide, wide};
use crate::store::{err, Res};
use parking_lot::Mutex;
use serde::Serialize;
use std::collections::HashMap;
use windows::core::{Interface, GUID, HRESULT, PCWSTR};
use windows::Win32::Devices::FunctionDiscovery::PKEY_Device_FriendlyName;
use windows::Win32::Foundation::S_OK;
use windows::Win32::Media::Audio::Endpoints::*;
use windows::Win32::Media::Audio::*;
use windows::Win32::Storage::FileSystem::{GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW};
use windows::Win32::System::Com::*;

#[derive(Serialize, PartialEq, Debug)]
pub struct Device {
    id: String,
    name: String,
    current: bool,
}
#[derive(Serialize, Clone, Copy)]
pub struct Level {
    volume: f32,
    muted: bool,
    /// How loud it is right now, 0 to 1.
    peak: f32,
}
#[derive(Serialize)]
pub struct Program {
    /// Path of the program, or `system` for Windows' own sounds.
    key: String,
    name: String,
    #[serde(flatten)]
    level: Level,
}
#[derive(Serialize)]
pub struct Mixer {
    outputs: Vec<Device>,
    inputs: Vec<Device>,
    speakers: Option<Level>,
    mic: Option<Level>,
    programs: Vec<Program>,
}

/// Selecting the default device is what the Windows sound page does through this interface. Microsoft has not
/// documented it, so every failure is reported and the page offers Windows' own settings instead.
#[windows_core::interface("f8679f50-850a-41cf-9c72-430f290290c8")]
unsafe trait IPolicyConfig: windows_core::IUnknown {
    fn a(&self) -> HRESULT;
    fn b(&self) -> HRESULT;
    fn c(&self) -> HRESULT;
    fn d(&self) -> HRESULT;
    fn e(&self) -> HRESULT;
    fn f(&self) -> HRESULT;
    fn g(&self) -> HRESULT;
    fn h(&self) -> HRESULT;
    fn i(&self) -> HRESULT;
    fn j(&self) -> HRESULT;
    fn set_default(&self, id: PCWSTR, role: ERole) -> HRESULT;
}
const POLICY: GUID = GUID::from_u128(0x870af99c_171d_4f9e_af0d_e63df40c2bc9);

unsafe fn devices() -> windows::core::Result<IMMDeviceEnumerator> {
    CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
}

unsafe fn id_of(d: &IMMDevice) -> windows::core::Result<String> {
    let p = d.GetId()?;
    let s = p.to_string().unwrap_or_default();
    CoTaskMemFree(Some(p.0 as *const _));
    Ok(s)
}

unsafe fn list(e: &IMMDeviceEnumerator, flow: EDataFlow) -> windows::core::Result<Vec<Device>> {
    let now = e.GetDefaultAudioEndpoint(flow, eMultimedia).and_then(|d| id_of(&d)).unwrap_or_default();
    let all = e.EnumAudioEndpoints(flow, DEVICE_STATE_ACTIVE)?;
    let mut out = vec![];
    for i in 0..all.GetCount()? {
        let d = all.Item(i)?;
        let id = id_of(&d)?;
        let name = d.OpenPropertyStore(STGM_READ).and_then(|s| s.GetValue(&PKEY_Device_FriendlyName)).map(|v| v.to_string()).unwrap_or_default();
        out.push(Device { current: id == now, id, name });
    }
    Ok(out)
}

unsafe fn endpoint(e: &IMMDeviceEnumerator, flow: EDataFlow) -> windows::core::Result<(IAudioEndpointVolume, Level)> {
    let d = e.GetDefaultAudioEndpoint(flow, eMultimedia)?;
    let v: IAudioEndpointVolume = d.Activate(CLSCTX_ALL, None)?;
    let peak = d.Activate::<IAudioMeterInformation>(CLSCTX_ALL, None).and_then(|m| m.GetPeakValue()).unwrap_or(0.0);
    let level = Level { volume: v.GetMasterVolumeLevelScalar()?, muted: v.GetMute()?.as_bool(), peak };
    Ok((v, level))
}

/// What a program calls itself ("Google Chrome"), from its version information.
pub fn title(exe: &str) -> String {
    static KNOWN: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);
    KNOWN.lock().get_or_insert_default().entry(exe.into()).or_insert_with(|| unsafe { described(exe) }.unwrap_or_else(|| dock::stem(exe))).clone()
}
unsafe fn described(exe: &str) -> Option<String> {
    let w = wide(exe);
    let p = PCWSTR(w.as_ptr());
    let n = GetFileVersionInfoSizeW(p, None);
    if n == 0 {
        return None;
    }
    let mut data = vec![0u8; n as usize];
    GetFileVersionInfoW(p, None, n, data.as_mut_ptr() as *mut _).ok()?;
    let ask = |what: &str| {
        let (q, mut at, mut len) = (wide(what), std::ptr::null_mut(), 0u32);
        VerQueryValueW(data.as_ptr() as *const _, PCWSTR(q.as_ptr()), &mut at, &mut len).as_bool().then_some((at, len as usize)).filter(|r| r.1 > 0)
    };
    let (at, _) = ask(r"\VarFileInfo\Translation")?;
    let (lang, page) = (*(at as *const u16), *(at as *const u16).add(1));
    let (at, len) = ask(&format!(r"\StringFileInfo\{lang:04x}{page:04x}\FileDescription"))?;
    let name = unwide(std::slice::from_raw_parts(at as *const u16, len)).trim().to_string();
    (!name.is_empty()).then_some(name)
}

/// Every open sound of the current speakers, with the program it belongs to.
unsafe fn sounds(e: &IMMDeviceEnumerator) -> windows::core::Result<Vec<(String, IAudioSessionControl2)>> {
    let m: IAudioSessionManager2 = e.GetDefaultAudioEndpoint(eRender, eMultimedia)?.Activate(CLSCTX_ALL, None)?;
    let list = m.GetSessionEnumerator()?;
    let mut out = vec![];
    for i in 0..list.GetCount()? {
        let Ok(s) = list.GetSession(i).and_then(|s| s.cast::<IAudioSessionControl2>()) else { continue };
        if s.GetState().is_ok_and(|x| x == AudioSessionStateExpired) {
            continue;
        }
        let key = if s.IsSystemSoundsSession() == S_OK { Some("system".into()) } else { dock::exe_of(s.GetProcessId().unwrap_or(0)) };
        // Unseen tests only know their own player, so they cannot turn down what someone is listening to.
        let other = |k: &String| crate::system::testing() && !std::env::var("AURA_MEDIA_ONLY").is_ok_and(|p| k.to_lowercase().ends_with(&p.to_lowercase()));
        if let Some(k) = key.filter(|k| !other(k)) {
            out.push((k, s));
        }
    }
    Ok(out)
}

#[tauri::command(async)]
pub fn mixer_get() -> Res<Mixer> {
    let _com = Com::new();
    unsafe {
        let e = devices().map_err(err)?;
        let mut programs: Vec<Program> = vec![];
        // Without speakers there is nothing to list, which is not an error.
        for (key, s) in sounds(&e).unwrap_or_default() {
            let Ok(v) = s.cast::<ISimpleAudioVolume>() else { continue };
            let peak = s.cast::<IAudioMeterInformation>().and_then(|m| m.GetPeakValue()).unwrap_or(0.0);
            let level = Level { volume: v.GetMasterVolume().unwrap_or(1.0), muted: v.GetMute().is_ok_and(|m| m.as_bool()), peak };
            match programs.iter_mut().find(|p| p.key == key) {
                Some(p) => p.level.peak = p.level.peak.max(peak),
                None => programs.push(Program { name: if key == "system" { "System sounds".into() } else { title(&key) }, key, level }),
            }
        }
        programs.sort_by_key(|p| (p.key == "system", p.name.to_lowercase()));
        Ok(Mixer {
            outputs: list(&e, eRender).map_err(err)?,
            inputs: list(&e, eCapture).map_err(err)?,
            speakers: endpoint(&e, eRender).ok().map(|v| v.1),
            mic: endpoint(&e, eCapture).ok().map(|v| v.1),
            programs,
        })
    }
}

/// `what` is `speakers`, `mic`, or a program's key.
#[tauri::command(async)]
pub fn mixer_set(what: String, volume: Option<f32>, muted: Option<bool>) -> Res<()> {
    let _com = Com::new();
    let volume = volume.map(|v| v.clamp(0.0, 1.0));
    unsafe {
        let e = devices().map_err(err)?;
        let flow = match what.as_str() {
            "speakers" => Some(eRender),
            "mic" => Some(eCapture),
            _ => None,
        };
        if let Some(flow) = flow {
            if crate::system::hands_off(&format!("{what} {volume:?} {muted:?}")) {
                return Ok(());
            }
            let (v, _) = endpoint(&e, flow).map_err(|_| "No device is connected.".to_string())?;
            if let Some(x) = volume {
                v.SetMasterVolumeLevelScalar(x, std::ptr::null()).map_err(err)?;
            }
            if let Some(m) = muted {
                v.SetMute(m, std::ptr::null()).map_err(err)?;
            }
            return Ok(());
        }
        let mut found = false;
        for (_, s) in sounds(&e).map_err(err)?.into_iter().filter(|s| s.0 == what) {
            let Ok(v) = s.cast::<ISimpleAudioVolume>() else { continue };
            found = true;
            if let Some(x) = volume {
                v.SetMasterVolume(x, std::ptr::null()).map_err(err)?;
            }
            if let Some(m) = muted {
                v.SetMute(m, std::ptr::null()).map_err(err)?;
            }
        }
        if found { Ok(()) } else { Err("That program has stopped playing sound.".into()) }
    }
}

/// Makes a device the one programs use, for calls as well.
#[tauri::command(async)]
pub fn mixer_device(id: String) -> Res<()> {
    let _com = Com::new();
    unsafe {
        let e = devices().map_err(err)?;
        // Only ever a device Windows lists as working.
        if ![eRender, eCapture].into_iter().any(|f| list(&e, f).is_ok_and(|l| l.iter().any(|d| d.id == id))) {
            return Err("That device is no longer connected.".into());
        }
        if crate::system::hands_off(&format!("device {id}")) {
            return Ok(());
        }
        let set = || -> windows::core::Result<()> {
            let p: IPolicyConfig = CoCreateInstance(&POLICY, None, CLSCTX_ALL)?;
            let w = wide(&id);
            for role in [eConsole, eMultimedia, eCommunications] {
                p.set_default(PCWSTR(w.as_ptr()), role).ok()?;
            }
            Ok(())
        };
        set().map_err(|_| "Windows did not accept the change. Choose the device in Windows sound settings.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn programs_say_their_name() {
        let n = title(r"C:\Windows\explorer.exe");
        assert!(!n.is_empty() && n != "Explorer", "{n}");
        assert_eq!(title(r"C:\nowhere\some-tool.exe"), "Some-tool");
    }

    /// Reads the real devices, then sets everything to what it already is.
    #[test]
    #[ignore]
    fn real_devices_accept_their_own_values() {
        let m = mixer_get().unwrap();
        println!("{} outputs, {} inputs, {} programs", m.outputs.len(), m.inputs.len(), m.programs.len());
        let s = m.speakers.unwrap();
        mixer_set("speakers".into(), Some(s.volume), Some(s.muted)).unwrap();
        let now = m.outputs.iter().find(|d| d.current).unwrap();
        mixer_device(now.id.clone()).unwrap();
        let after = mixer_get().unwrap();
        assert_eq!(after.outputs, m.outputs);
        assert!((after.speakers.unwrap().volume - s.volume).abs() < 0.005);
        if let (Some(a), Some(b)) = (m.mic, after.mic) {
            assert!((a.volume - b.volume).abs() < 0.005 && a.muted == b.muted);
        }
    }
}
