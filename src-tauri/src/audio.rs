//! Volume of the program that is playing, as in the Windows volume mixer. Works for any player without signing in.

use crate::media::Media;
use crate::store::{err, Res};
use tauri::State;
use windows::core::{Interface, PWSTR};
use windows::Win32::Foundation::{CloseHandle, ERROR_SUCCESS};
use windows::Win32::Media::Audio::*;
use windows::Win32::Storage::Packaging::Appx::GetApplicationUserModelId;
use windows::Win32::System::Com::*;
use windows::Win32::System::Threading::*;

/// Program file name without `.exe`, and its app id when it is a packaged app.
fn identity(pid: u32) -> (String, String) {
    unsafe {
        let Ok(h) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else { return Default::default() };
        let mut b = [0u16; 1024];
        let mut n = b.len() as u32;
        let exe = QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, PWSTR(b.as_mut_ptr()), &mut n)
            .map(|_| String::from_utf16_lossy(&b[..n as usize]))
            .unwrap_or_default();
        let mut a = [0u16; 512];
        let mut n = a.len() as u32;
        let id = if GetApplicationUserModelId(h, &mut n, Some(PWSTR(a.as_mut_ptr()))) == ERROR_SUCCESS {
            crate::monitors::unwide(&a)
        } else {
            String::new()
        };
        let _ = CloseHandle(h);
        let stem = exe.rsplit('\\').next().unwrap_or("").to_lowercase();
        (stem.trim_end_matches(".exe").into(), id.to_lowercase())
    }
}

/// Whether a process is the player that Windows calls `source`.
pub fn matches(source: &str, exe: &str, app_id: &str) -> bool {
    let s = source.to_lowercase();
    if exe.is_empty() || s.is_empty() {
        return false;
    }
    if !app_id.is_empty() && s == app_id {
        return true;
    }
    // Desktop programs register under their file name, a short name ("MSEdge"), or a name containing either.
    let last = s.rsplit(['\\', '/']).next().unwrap_or(&s);
    let last = last.trim_end_matches(".exe");
    let named = last == exe || last.split(['.', '!', '_', '-', ' ']).any(|part| part == exe);
    named || (exe == "firefox" && (s.contains("firefox") || s == "308046b0af4a39cb"))
}

fn sessions(source: &str) -> windows::core::Result<Vec<ISimpleAudioVolume>> {
    let mut out = vec![];
    unsafe {
        let devices: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        // Players can be sent to another output, so look at every active one.
        let all = devices.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE)?;
        for d in 0..all.GetCount()? {
            let Ok(m) = all.Item(d).and_then(|x| x.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None)) else { continue };
            let list = m.GetSessionEnumerator()?;
            for i in 0..list.GetCount()? {
                let Ok(s) = list.GetSession(i).and_then(|s| s.cast::<IAudioSessionControl2>()) else { continue };
                let (exe, id) = identity(s.GetProcessId().unwrap_or(0));
                if matches(source, &exe, &id) {
                    out.push(s.cast()?);
                }
            }
        }
    }
    Ok(out)
}

fn with<T>(source: &str, f: impl FnOnce(Vec<ISimpleAudioVolume>) -> windows::core::Result<T>) -> Res<T> {
    unsafe {
        let com = CoInitializeEx(None, COINIT_MULTITHREADED).is_ok();
        let r = sessions(source).and_then(f).map_err(err);
        if com {
            CoUninitialize();
        }
        r
    }
}

/// 0 to 1, or null when the player has no sound open yet or cannot be recognised.
#[tauri::command(async)]
pub fn media_volume(m: State<Media>) -> Res<Option<f32>> {
    let Some(source) = m.source() else { return Ok(None) };
    with(&source, |v| unsafe {
        let Some(s) = v.first() else { return Ok(None) };
        Ok(Some(if s.GetMute()?.as_bool() { 0.0 } else { s.GetMasterVolume()? }))
    })
}

#[tauri::command(async)]
pub fn media_volume_set(m: State<Media>, value: f32) -> Res<()> {
    let source = m.source().ok_or("Nothing is playing.")?;
    with(&source, |v| unsafe {
        for s in v {
            s.SetMasterVolume(value.clamp(0.0, 1.0), std::ptr::null())?;
            s.SetMute(value <= 0.0, std::ptr::null())?;
        }
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::matches;
    #[test]
    fn players_are_matched_to_their_process() {
        assert!(matches("Spotify.exe", "spotify", ""));
        assert!(matches("SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify", "spotify", "spotifyab.spotifymusic_zpdnekdrzrea0!spotify"));
        assert!(matches("MSEdge", "msedge", ""));
        assert!(matches("308046B0AF4A39CB", "firefox", ""));
        assert!(matches(r"C:\Apps\foobar2000\foobar2000.exe", "foobar2000", ""));
        assert!(!matches("Spotify.exe", "msedge", ""));
        assert!(!matches("Chrome", "", ""));
    }
}
