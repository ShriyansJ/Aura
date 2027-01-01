//! Synced lyrics from LRCLIB. Off until the user turns it on, because it sends the track's name to that service.
//! Answers are kept, including "there are none", so each track is asked about once.

use crate::http;
use crate::store::{err, Res, Store};
use parking_lot::Mutex;
use serde::Serialize;
use serde_json::Value;
use std::time::{Duration, Instant};
use tauri::State;

#[derive(Serialize, Clone, Default, PartialEq, Debug)]
pub struct Lyrics {
    /// Timed lines in LRC form, when the service has them.
    pub synced: Option<String>,
    pub plain: Option<String>,
    pub instrumental: bool,
}

/// Set when the service asks clients to slow down.
static WAIT: Mutex<Option<Instant>> = Mutex::new(None);

/// Browsers report a video's title, such as "Artist - Song (Official Video)". Players report clean names, which
/// pass through unchanged apart from a trailing remaster or featuring note.
pub fn clean(title: &str, artist: &str) -> (String, String) {
    let noise = ["official", "video", "audio", "lyric", "visuali", "remaster", "feat", "ft.", "with ", "hd", "hq", "4k", "mv", "m/v"];
    let mut t = String::new();
    let mut rest = title;
    while let Some(i) = rest.find(['(', '[']) {
        let close = if rest[i..].starts_with('(') { ')' } else { ']' };
        let Some(j) = rest[i..].find(close).map(|j| i + j) else { break };
        let inner = rest[i + 1..j].to_lowercase();
        t += &rest[..i];
        if !noise.iter().any(|n| inner.split_whitespace().any(|w| w.starts_with(n.trim()))) {
            t += &rest[i..=j];
        }
        rest = &rest[j + 1..];
    }
    t += rest;
    let mut a = artist.trim_end_matches(" - Topic").trim_end_matches("VEVO").trim().to_string();
    let t = t.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut name = t.clone();
    if let Some((left, right)) = t.split_once(" - ") {
        let r = right.to_lowercase();
        if noise.iter().any(|n| r.starts_with(n)) || r.contains("remaster") || r.contains("version") {
            name = left.trim().into();
        } else if a.is_empty() || same(left, &a) {
            a = left.trim().into();
            name = right.trim().into();
        }
    }
    (name, a)
}

fn key(s: &str) -> String {
    s.to_lowercase().chars().filter(|c| c.is_alphanumeric()).collect()
}
fn same(a: &str, b: &str) -> bool {
    let (a, b) = (key(a), key(b));
    !a.is_empty() && !b.is_empty() && (a.contains(&b) || b.contains(&a))
}

fn lyrics(v: &Value) -> Lyrics {
    let text = |k: &str| v[k].as_str().filter(|s| !s.trim().is_empty()).map(String::from);
    Lyrics { synced: text("syncedLyrics"), plain: text("plainLyrics"), instrumental: v["instrumental"] == true }
}

/// The best search result for this exact recording. A wrong song is worse than none, so names and length must fit.
fn pick(list: &Value, title: &str, artist: &str, seconds: f64) -> Option<Lyrics> {
    list.as_array()?
        .iter()
        .filter(|v| {
            same(v["trackName"].as_str().unwrap_or(""), title)
                && (artist.is_empty() || same(v["artistName"].as_str().unwrap_or(""), artist))
                && (seconds <= 0.0 || (v["duration"].as_f64().unwrap_or(0.0) - seconds).abs() <= 4.0)
        })
        .min_by_key(|v| {
            let off = (v["duration"].as_f64().unwrap_or(0.0) - seconds).abs() * 10.0;
            (v["syncedLyrics"].as_str().is_none_or(str::is_empty), off as i64)
        })
        .map(lyrics)
}

fn ask(url: &str) -> Res<Option<Value>> {
    if WAIT.lock().is_some_and(|t| t > Instant::now()) {
        return Err("The lyrics service asked for a pause. They will be back shortly.".into());
    }
    let (code, text) = http::get(url).map_err(|_| "Could not reach the lyrics service.".to_string())?;
    match code {
        200 => serde_json::from_str(&text).map(Some).map_err(err),
        404 => Ok(None),
        429 => {
            *WAIT.lock() = Some(Instant::now() + Duration::from_secs(90));
            Err("The lyrics service asked for a pause. They will be back shortly.".into())
        }
        c => Err(format!("The lyrics service answered with error {c}.")),
    }
}

fn find(title: &str, artist: &str, album: &str, seconds: f64) -> Res<Lyrics> {
    let (title, artist) = clean(title, artist);
    let e = |s: &str| http::encode(s);
    if !artist.is_empty() && seconds > 0.0 {
        let mut url = format!(
            "https://lrclib.net/api/get?track_name={}&artist_name={}&duration={}",
            e(&title), e(&artist), seconds.round()
        );
        if !album.is_empty() {
            url += &format!("&album_name={}", e(album));
        }
        if let Some(l) = ask(&url)?.map(|v| lyrics(&v)).filter(|l| l.synced.is_some() || l.instrumental) {
            return Ok(l);
        }
    }
    let mut url = format!("https://lrclib.net/api/search?track_name={}", e(&title));
    if !artist.is_empty() {
        url += &format!("&artist_name={}", e(&artist));
    }
    Ok(ask(&url)?.and_then(|v| pick(&v, &title, &artist, seconds)).unwrap_or_default())
}

#[tauri::command(async)]
pub fn lyrics_get(store: State<Store>, title: String, artist: String, album: String, seconds: f64) -> Res<Lyrics> {
    if !store.flag("/music/lyrics") || title.is_empty() {
        return Ok(Lyrics::default());
    }
    // The notch and a widget ask at the same moment. The second finds the first one's answer.
    static ONE: Mutex<()> = Mutex::new(());
    let _one = ONE.lock();
    let id = format!("{}|{}|{}", key(&title), key(&artist), seconds.round());
    if let Some((synced, plain, instrumental)) = store.lyrics_cached(&id) {
        return Ok(Lyrics { synced, plain, instrumental });
    }
    let l = find(&title, &artist, &album, seconds)?;
    store.lyrics_keep(&id, l.synced.as_deref(), l.plain.as_deref(), l.instrumental)?;
    Ok(l)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn video_titles_become_songs() {
        let c = |t, a| clean(t, a);
        let is = |x: (String, String), t: &str, a: &str| assert_eq!(x, (t.to_string(), a.to_string()));
        is(c("The Band - Blue Song (Official Video)", "TheBandVEVO"), "Blue Song", "The Band");
        is(c("Blue Song (Live at Home)", "The Band"), "Blue Song (Live at Home)", "The Band");
        is(c("Blue Song - 2011 Remaster", "The Band - Topic"), "Blue Song", "The Band");
        is(c("Blue - Green", "Someone"), "Blue - Green", "Someone");
        is(c("Broken (title", "A"), "Broken (title", "A");
    }

    #[test]
    fn only_the_same_recording_is_accepted() {
        let list = json!([
            {"trackName": "Blue Song", "artistName": "Other", "duration": 200.0, "syncedLyrics": "[00:01.00]x"},
            {"trackName": "Blue Song", "artistName": "The Band", "duration": 260.0, "syncedLyrics": "[00:01.00]x"},
            {"trackName": "Blue Song", "artistName": "The Band", "duration": 200.0, "plainLyrics": "p"},
            {"trackName": "Blue Song", "artistName": "The Band", "duration": 202.0, "syncedLyrics": "[00:01.00]right"},
        ]);
        assert_eq!(pick(&list, "blue song", "the band", 200.0).unwrap().synced.as_deref(), Some("[00:01.00]right"));
        assert!(pick(&list, "blue song", "the band", 100.0).is_none());
        assert!(pick(&list, "red song", "the band", 200.0).is_none());
    }
}
