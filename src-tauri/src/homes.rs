//! What to pin and start for a program that is running.
//!
//! The file behind a window is often the wrong thing to start. Steam's window belongs to a helper, games from Steam
//! and Epic have to be started by their launcher, and programs that update themselves move to a new folder each time.
//! The Windows taskbar has the same problem and the same answers: what the window says about itself, then the
//! Start menu.

use crate::dock::{identify, stem};
use crate::wallpaper::Com;
use parking_lot::Mutex;
use serde::Serialize;
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

#[derive(Serialize, Clone, PartialEq, Debug, Default)]
pub struct Home {
    /// What Windows opens: a shortcut, a program, or a launcher's address.
    pub target: String,
    pub title: String,
    /// The program behind it, when it has one of its own.
    pub exe: Option<String>,
    /// Where the icon comes from.
    pub icon: String,
}

/// A shortcut in the Start menu.
#[derive(Clone, Default)]
pub struct Link {
    pub path: String,
    pub title: String,
    pub exe: String,
    pub args: String,
    pub aumid: Option<String>,
}

fn plain(s: &str) -> String {
    s.replace('/', "\\").trim_end_matches('\\').to_lowercase()
}
fn letters(s: &str) -> String {
    s.to_lowercase().chars().filter(|c| c.is_alphanumeric()).collect()
}
/// Whether `file` is somewhere inside `dir`.
fn inside(file: &str, dir: &str) -> bool {
    let d = plain(dir);
    !d.is_empty() && plain(file).strip_prefix(&d).is_some_and(|r| r.starts_with('\\'))
}

/// Addresses that start a game through the launcher that owns it.
pub fn launcher(url: &str) -> bool {
    ["steam://rungameid/", "com.epicgames.launcher://apps/"].iter().any(|p| url.to_lowercase().starts_with(p))
}

/// A game in a Steam library. The library's own list gives its name and number.
fn steam(exe: &str) -> Option<Home> {
    const COMMON: &str = r"\steamapps\common\";
    let at = exe.replace('/', "\\").to_ascii_lowercase().find(COMMON)?;
    let folder = exe.get(at + COMMON.len()..)?.split(['\\', '/']).next()?;
    for f in std::fs::read_dir(Path::new(exe.get(..at)?).join("steamapps")).ok()?.flatten() {
        let name = f.file_name().to_string_lossy().to_lowercase();
        let Some(id) = name.strip_prefix("appmanifest_").and_then(|n| n.strip_suffix(".acf")) else { continue };
        let Ok(text) = std::fs::read_to_string(f.path()) else { continue };
        let read = |key: &str| text.lines().find_map(|l| l.trim().strip_prefix(&format!("\"{key}\""))).map(|v| v.trim().trim_matches('"').to_string());
        if id.bytes().all(|b| b.is_ascii_digit()) && read("installdir").is_some_and(|d| d.to_lowercase() == folder.to_lowercase()) {
            return Some(Home { target: format!("steam://rungameid/{id}"), title: read("name").unwrap_or_else(|| folder.into()), exe: None, icon: exe.into() });
        }
    }
    None
}

pub struct EpicGame {
    pub target: String,
    pub title: String,
    pub folder: String,
    pub exe: String,
}

/// Where the Epic Games Launcher keeps one small file for each game.
pub fn manifests() -> PathBuf {
    let test = cfg!(debug_assertions).then(|| std::env::var("AURA_EPIC_ROOT").ok()).flatten();
    test.map_or_else(|| PathBuf::from(std::env::var("ProgramData").unwrap_or_default()).join(r"Epic\EpicGamesLauncher\Data\Manifests"), PathBuf::from)
}

pub fn epic_games(manifests: &Path) -> Vec<EpicGame> {
    let read = |p: PathBuf| {
        let v: Value = serde_json::from_str(&std::fs::read_to_string(p).ok()?).ok()?;
        let s = |k: &str| v[k].as_str().filter(|s| !s.is_empty());
        // Extra content and engine plugins have entries of their own, in the same folder as what they belong to.
        if v["bIsApplication"] != true {
            return None;
        }
        let (folder, run) = (s("InstallLocation")?, s("LaunchExecutable")?);
        let id = [s("CatalogNamespace")?, s("CatalogItemId")?, s("AppName")?].join("%3A");
        Some(EpicGame { target: format!("com.epicgames.launcher://apps/{id}?action=launch&silent=true"), title: s("DisplayName")?.into(), folder: folder.into(), exe: format!("{folder}\\{run}").replace('/', "\\") })
    };
    std::fs::read_dir(manifests).into_iter().flatten().flatten().map(|f| f.path()).filter(|p| p.extension().is_some_and(|e| e == "item")).filter_map(read).collect()
}

fn epic(exe: &str, manifests: &Path) -> Option<Home> {
    let g = epic_games(manifests).into_iter().find(|g| inside(exe, &g.folder))?;
    Some(Home { target: g.target, title: g.title, exe: None, icon: exe.into() })
}

fn from_link(l: &Link, own: bool) -> Home {
    Home { target: l.path.clone(), title: l.title.clone(), exe: own.then(|| l.exe.clone()).filter(|e| !e.is_empty()), icon: l.path.clone() }
}

/// The Start menu entry for a program.
fn shortcut(exe: &str, aumid: Option<&str>, links: &[Link]) -> Option<Home> {
    // Windows' own way of tying a window to a shortcut. Also tells web apps apart from the browser they run in.
    if let Some(l) = aumid.and_then(|a| links.iter().find(|l| l.aumid.as_deref().is_some_and(|x| x.eq_ignore_ascii_case(a)))) {
        return Some(from_link(l, plain(&l.exe) == plain(exe)));
    }
    // With arguments it would start something more particular than the program.
    if let Some(l) = links.iter().filter(|l| l.args.is_empty() && plain(&l.exe) == plain(exe)).min_by_key(|l| l.title.len()) {
        return Some(from_link(l, true));
    }
    // Riot's games are started by its client, from a shortcut named like the game's folder.
    let parts: Vec<&str> = exe.split('\\').collect();
    if let Some(game) = parts.iter().position(|p| p.eq_ignore_ascii_case("Riot Games")).and_then(|i| parts.get(i + 1)) {
        if let Some(l) = links.iter().find(|l| l.args.contains("--launch-product=") && letters(&l.title) == letters(game)) {
            return Some(from_link(l, false));
        }
    }
    // A program of the same name higher up in the same folder: the real one runs in a folder that changes with every
    // update, or it is a helper that draws the window.
    let name = letters(&stem(exe));
    let name = name.strip_suffix("webhelper").or(name.strip_suffix("helper")).filter(|n| !n.is_empty()).unwrap_or(&name);
    let above = |l: &&Link| letters(&l.title) == name && Path::new(&l.exe).parent().is_some_and(|d| d.parent().is_some() && inside(exe, &d.to_string_lossy()));
    links.iter().filter(above).min_by_key(|l| l.args.len()).map(|l| from_link(l, true))
}

/// The program in a command line that has nothing but a program in it.
fn bare_program(command: &str) -> Option<String> {
    let c = command.trim().trim_matches('"');
    (c.to_lowercase().ends_with(".exe") && Path::new(c).is_absolute() && Path::new(c).is_file()).then(|| c.to_string())
}

/// Steam and Epic first, since their games often have no shortcut, or an old one.
/// `says` is the command and name a window gives for starting its program again.
fn choose(exe: &str, aumid: Option<&str>, says: Option<(&str, &str)>, links: &[Link], manifests: &Path) -> Option<Home> {
    if let Some(h) = steam(exe).or_else(|| epic(exe, manifests)) {
        return Some(h);
    }
    let real = says.and_then(|(c, _)| bare_program(c));
    if let Some(h) = shortcut(real.as_deref().unwrap_or(exe), aumid, links) {
        return Some(h);
    }
    let real = real.filter(|r| plain(r) != plain(exe))?;
    // Names can also be references into a program's resources, which start with @.
    let title = says.map(|(_, n)| n).filter(|n| !n.is_empty() && !n.starts_with('@')).map_or_else(|| stem(&real), String::from);
    Some(Home { target: real.clone(), title, exe: Some(real.clone()), icon: real })
}

fn walk(dir: &Path, deep: usize, out: &mut Vec<PathBuf>) {
    for p in std::fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.path()) {
        if p.is_dir() {
            if deep > 0 {
                walk(&p, deep - 1, out);
            }
        } else if p.extension().is_some_and(|e| e.eq_ignore_ascii_case("lnk")) {
            out.push(p);
        }
    }
}

fn read_links() -> Vec<Link> {
    let _com = Com::new();
    let mut files = vec![];
    for v in ["APPDATA", "ProgramData"] {
        if let Ok(d) = std::env::var(v) {
            walk(&Path::new(&d).join(r"Microsoft\Windows\Start Menu\Programs"), 4, &mut files);
        }
    }
    files
        .into_iter()
        .filter_map(|p| {
            let path = p.to_string_lossy().to_string();
            let title = p.file_stem()?.to_string_lossy().to_string();
            // Some installers leave shortcuts with an invisible name.
            if letters(&title).is_empty() {
                return None;
            }
            let i = identify(&path);
            Some(Link { path, title, exe: i.exe.unwrap_or_default(), args: i.args, aumid: i.aumid })
        })
        .collect()
}

static LINKS: Mutex<Option<(Instant, Arc<Vec<Link>>)>> = Mutex::new(None);
/// The Start menu's shortcuts, read again when the last reading is older than `age`.
pub fn links(age: Duration) -> Arc<Vec<Link>> {
    let mut l = LINKS.lock();
    match &*l {
        Some((t, v)) if t.elapsed() < age => v.clone(),
        _ => {
            let v = Arc::new(read_links());
            *l = Some((Instant::now(), v.clone()));
            v
        }
    }
}

pub fn find(exe: &str, aumid: Option<&str>, says: Option<(&str, &str)>) -> Option<Home> {
    look(exe, aumid, says, Duration::from_secs(600))
}
fn look(exe: &str, aumid: Option<&str>, says: Option<(&str, &str)>, age: Duration) -> Option<Home> {
    choose(exe, aumid, says, &links(age), &manifests())
}

/// For a pin made from a file. A program that has moved since is looked for by its file name.
pub fn of_file(exe: &str) -> Option<Home> {
    if let Some(h) = look(exe, None, None, Duration::from_secs(5)) {
        return Some(h);
    }
    if Path::new(exe).exists() {
        return None;
    }
    let file = Path::new(exe).file_name()?.to_string_lossy().to_lowercase();
    let all = links(Duration::from_secs(600));
    let l = all.iter().find(|l| l.args.is_empty() && Path::new(&l.exe).file_name().is_some_and(|f| f.to_string_lossy().to_lowercase() == file) && Path::new(&l.exe).is_file())?;
    Some(from_link(l, true))
}

/// The launcher's address inside an internet shortcut, the kind Steam and Epic put on the desktop.
pub fn of_url_file(path: &str) -> Option<String> {
    let text = path.to_lowercase().ends_with(".url").then(|| std::fs::read(path).ok()).flatten()?;
    String::from_utf8_lossy(&text).lines().find_map(|l| l.trim().strip_prefix("URL=").map(String::from)).filter(|u| launcher(u))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn link(title: &str, exe: &str, args: &str, aumid: Option<&str>) -> Link {
        Link { path: format!(r"C:\Menu\{title}.lnk"), title: title.into(), exe: exe.into(), args: args.into(), aumid: aumid.map(Into::into) }
    }
    fn temp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("aura-homes-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }
    fn title(h: Option<Home>) -> Option<String> {
        h.map(|h| h.title)
    }

    #[test]
    fn steam_games_start_through_steam() {
        let d = temp("steam");
        std::fs::create_dir_all(d.join("steamapps")).unwrap();
        std::fs::write(d.join("steamapps/appmanifest_12.acf"), "\"AppState\"\n{\n\t\"appid\"\t\t\"12\"\n\t\"name\"\t\t\"Other\"\n\t\"installdir\"\t\t\"other\"\n}").unwrap();
        std::fs::write(d.join("steamapps/appmanifest_431960.acf"), "\"AppState\"\n{\n\t\"name\"\t\t\"Wallpaper Engine\"\n\t\"installdir\"\t\t\"wallpaper_engine\"\n}").unwrap();
        let exe = d.join(r"steamapps\common\wallpaper_engine\bin\ui32.exe").to_string_lossy().to_string();
        let h = choose(&exe, None, None, &[link("ui32", &exe, "", None)], Path::new("")).unwrap();
        assert_eq!((h.target.as_str(), h.title.as_str(), h.exe), ("steam://rungameid/431960", "Wallpaper Engine", None));
        assert!(steam(&d.join(r"steamapps\common\gone\a.exe").to_string_lossy()).is_none());
        std::fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn epic_games_start_through_epic() {
        let d = temp("epic");
        let game = |app: bool, run: &str, name: &str| serde_json::json!({"bIsApplication": app, "LaunchExecutable": run, "DisplayName": name, "InstallLocation": r"C:\Games\Fortnite", "CatalogNamespace": "fn", "CatalogItemId": "4fe7", "AppName": name}).to_string();
        std::fs::write(d.join("a.item"), game(false, "", "Extra")).unwrap();
        std::fs::write(d.join("b.item"), game(true, "Go.exe", "Fortnite")).unwrap();
        let h = epic(r"C:\Games\Fortnite\Win64\Client-Shipping.exe", &d).unwrap();
        assert_eq!((h.target.as_str(), h.title.as_str()), ("com.epicgames.launcher://apps/fn%3A4fe7%3AFortnite?action=launch&silent=true", "Fortnite"));
        assert!(launcher(&h.target));
        // A folder that only begins the same is another program's.
        assert!(epic(r"C:\Games\Fortnite2\a.exe", &d).is_none());
        std::fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn the_start_menu_knows_the_rest() {
        let steam = r"C:\Program Files (x86)\Steam\steam.exe";
        let menu = [
            link("Steam", steam, "", None),
            link("Discord", r"C:\L\Discord\Update.exe", "--processStart Discord.exe", Some("com.squirrel.Discord.Discord")),
            link("Google Chrome", r"C:\C\chrome.exe", "--source-shortcut-location=start-menu", Some("Chrome")),
            link("Mail", r"C:\C\chrome_proxy.exe", "--app-id=x", Some("Chrome._crx_x")),
            link("Fox Private", r"C:\F\firefox.exe", "-private", None),
            link("Firefox", r"C:\F\firefox.exe", "", None),
            link("VALORANT", r"C:\Riot Games\Riot Client\RiotClientServices.exe", "--launch-product=valorant", None),
            link("Riot Client", r"C:\Riot Games\Riot Client\RiotClientServices.exe", "", None),
            link("Tool", r"C:\tool.exe", "", None),
        ];
        let f = |exe: &str, id: Option<&str>| title(shortcut(exe, id, &menu));
        let is = |s: &str| Some(s.to_string());
        assert_eq!(f(r"C:\Program Files (x86)\Steam\bin\cef\cef.win64\steamwebhelper.exe", Some("Valve.Steam.Client")), is("Steam"));
        assert_eq!(f(r"C:\L\Discord\app-1.0.9275\Discord.exe", None), is("Discord"));
        assert_eq!(f(r"C:\C\chrome.exe", Some("Chrome")), is("Google Chrome"));
        assert_eq!(f(r"C:\C\chrome.exe", Some("Chrome._crx_x")), is("Mail"));
        assert_eq!(f(r"C:\F\FIREFOX.exe", None), is("Firefox"));
        assert_eq!(f(r"C:\Riot Games\VALORANT\live\ShooterGame\Binaries\Win64\VALORANT-Win64-Shipping.exe", None), is("VALORANT"));
        assert_eq!(f(r"C:\Riot Games\Riot Client\RiotClientElectron\Riot Client.exe", None), is("Riot Client"));
        // The same name somewhere else is not the same program, nor is everything on a drive below a file at its top.
        assert_eq!(f(r"D:\Other\Discord.exe", None), None);
        assert_eq!(f(r"C:\x\tool.exe", None), None);
    }

    #[test]
    fn a_window_can_say_what_starts_it() {
        let d = temp("says");
        let real = d.join("main.exe").to_string_lossy().to_string();
        std::fs::write(&real, "").unwrap();
        let none = Path::new("");
        let h = choose(r"C:\x\helper9.exe", None, Some((&format!("\"{real}\""), "My App")), &[], none).unwrap();
        assert_eq!((h.target.as_str(), h.title.as_str()), (real.as_str(), "My App"));
        assert_eq!(title(choose(r"C:\x\helper9.exe", None, Some((&real, "@shell32.dll,-5")), &[], none)).as_deref(), Some("Main"));
        // Anything more than a program is not run, and neither is one that is not there.
        assert!(choose(r"C:\x\a.exe", None, Some((&format!("\"{real}\" --do"), "X")), &[], none).is_none());
        assert!(choose(r"C:\x\a.exe", None, Some((r"C:\no\such.exe", "X")), &[], none).is_none());
        std::fs::remove_dir_all(d).unwrap();
    }

    /// Reads this PC's own Start menu and games. Starts nothing.
    #[test]
    #[ignore]
    fn on_this_pc() {
        let t = Instant::now();
        println!("{} shortcuts in {:?}", links(Duration::ZERO).len(), t.elapsed());
        for e in std::env::var("AURA_LOOK_UP").unwrap_or_default().split('|').filter(|e| !e.is_empty()) {
            println!("{e}\n   {:?}", of_file(e));
        }
    }
}
