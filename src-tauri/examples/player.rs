//! Test tool: a silent music player that Windows treats like any other. It reads `title|artist|seconds|position`
//! lines from `cmd.txt` in the given folder and writes what it was asked to do to `did.txt`.
use std::{fs, io::Write, path::PathBuf, sync::mpsc, time::*};
use windows::{core::*, Foundation::*, Media::Core::MediaSource, Media::Playback::MediaPlayer, Media::*};

fn main() -> Result<()> {
    let dir = PathBuf::from(std::env::args().nth(1).expect("folder"));
    let n = 8000u32 * 30;
    let mut w = b"RIFF".to_vec();
    w.extend((36 + n).to_le_bytes());
    w.extend(b"WAVEfmt \x10\0\0\0\x01\0\x01\0\x40\x1f\0\0\x40\x1f\0\0\x01\0\x08\0data");
    w.extend(n.to_le_bytes());
    w.resize(w.len() + n as usize, 128); // True silence.
    fs::write(dir.join("silence.wav"), w).unwrap();

    let p = MediaPlayer::new()?;
    p.SetIsLoopingEnabled(true)?;
    p.CommandManager()?.SetIsEnabled(false)?;
    let url = format!("file:///{}/silence.wav", dir.display()).replace('\\', "/");
    p.SetSource(&MediaSource::CreateFromUri(&Uri::CreateUri(&HSTRING::from(url))?)?)?;
    let c = p.SystemMediaTransportControls()?;
    c.SetIsEnabled(true)?;
    c.SetIsPlayEnabled(true)?;
    c.SetIsPauseEnabled(true)?;
    c.SetIsNextEnabled(true)?;
    c.SetShuffleEnabled(false)?;
    c.SetAutoRepeatMode(MediaPlaybackAutoRepeatMode::None)?;
    let (tx, rx) = mpsc::channel::<(String, i64)>();
    let (a, b, r, d) = (tx.clone(), tx.clone(), tx.clone(), tx);
    c.ButtonPressed(&TypedEventHandler::new(move |_, e: Ref<SystemMediaTransportControlsButtonPressedEventArgs>| {
        let name = match e.ok()?.Button()? {
            SystemMediaTransportControlsButton::Play => "play",
            SystemMediaTransportControlsButton::Pause => "pause",
            SystemMediaTransportControlsButton::Next => "next",
            _ => "other",
        };
        let _ = a.send((name.into(), 0));
        Ok(())
    }))?;
    c.PlaybackPositionChangeRequested(&TypedEventHandler::new(move |_, e: Ref<PlaybackPositionChangeRequestedEventArgs>| {
        let _ = b.send(("seek".into(), e.ok()?.RequestedPlaybackPosition()?.Duration));
        Ok(())
    }))?;
    c.ShuffleEnabledChangeRequested(&TypedEventHandler::new(move |_, e: Ref<ShuffleEnabledChangeRequestedEventArgs>| {
        let _ = d.send(("shuffle".into(), e.ok()?.RequestedShuffleEnabled()? as i64));
        Ok(())
    }))?;
    c.AutoRepeatModeChangeRequested(&TypedEventHandler::new(move |_, e: Ref<AutoRepeatModeChangeRequestedEventArgs>| {
        let _ = r.send(("repeat".into(), e.ok()?.RequestedAutoRepeatMode()?.0 as i64));
        Ok(())
    }))?;
    let mut length = TimeSpan::default();
    let show = |at: TimeSpan, length: TimeSpan| -> Result<()> {
        let t = SystemMediaTransportControlsTimelineProperties::new()?;
        t.SetEndTime(length)?;
        t.SetMaxSeekTime(length)?;
        t.SetPosition(at)?;
        c.UpdateTimelineProperties(&t)
    };
    let secs = |s: &str| TimeSpan { Duration: s.trim().parse::<i64>().unwrap_or(0) * 10_000_000 };
    let began = Instant::now();
    // Ends by itself if a test forgets it.
    while began.elapsed() < Duration::from_secs(600) {
        if let Ok((what, x)) = rx.recv_timeout(Duration::from_millis(60)) {
            match what.as_str() {
                "play" => p.Play().and_then(|_| c.SetPlaybackStatus(MediaPlaybackStatus::Playing))?,
                "pause" => p.Pause().and_then(|_| c.SetPlaybackStatus(MediaPlaybackStatus::Paused))?,
                "seek" => show(TimeSpan { Duration: x }, length)?,
                "shuffle" => c.SetShuffleEnabled(x == 1)?,
                "repeat" => c.SetAutoRepeatMode(MediaPlaybackAutoRepeatMode(x as i32))?,
                _ => {}
            }
            let mut f = fs::OpenOptions::new().append(true).create(true).open(dir.join("did.txt")).unwrap();
            writeln!(f, "{what} {}", if what == "seek" { x / 10_000_000 } else { x }).unwrap();
        }
        let Ok(cmd) = fs::read_to_string(dir.join("cmd.txt")) else { continue };
        let _ = fs::remove_file(dir.join("cmd.txt"));
        let v: Vec<&str> = cmd.trim().split('|').collect();
        let [title, artist, s, at] = v[..] else { break };
        let u = c.DisplayUpdater()?;
        u.SetType(MediaPlaybackType::Music)?;
        u.MusicProperties()?.SetTitle(&HSTRING::from(title))?;
        u.MusicProperties()?.SetArtist(&HSTRING::from(artist))?;
        u.Update()?;
        length = secs(s);
        p.Play()?;
        c.SetPlaybackStatus(MediaPlaybackStatus::Playing)?;
        show(secs(at), length)?;
    }
    Ok(())
}
