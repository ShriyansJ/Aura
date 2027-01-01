//! Installed programs, as Windows' own list shows them: desktop ones from the registry and Store apps from the
//! package manager. Removing one always runs its own uninstaller, or opens the Windows page for Store apps.

use crate::dock::{self, InstalledApp};
use crate::wallpaper::Com;
use crate::monitors::{unwide, wide};
use crate::store::{err, Res, Store};
use crate::system::hands_off;
use serde::Serialize;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, State};
use windows::core::{HSTRING, PCWSTR, PWSTR};
use windows::ApplicationModel::PackageSignatureKind;
use windows::Management::Deployment::{PackageManager, PackageTypes};
use windows::Win32::Foundation::ERROR_SUCCESS;
use windows::Win32::System::Registry::*;
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

#[derive(Serialize, Clone, Default, Debug)]
pub struct Program {
    id: String,
    pub name: String,
    pub publisher: String,
    version: String,
    /// What the installer reported, which many leave out.
    size: Option<u64>,
    /// YYYY-MM-DD.
    installed: Option<String>,
    pub folder: Option<String>,
    /// Something Windows can draw an icon for.
    icon: Option<String>,
    /// Its entry in the Start menu.
    target: Option<String>,
    store: bool,
    removable: bool,
    #[serde(skip)]
    command: String,
}

const KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall";

struct Key(HKEY);
impl Key {
    fn open(root: HKEY, path: &str, how: REG_SAM_FLAGS) -> Option<Key> {
        let (w, mut k) = (wide(path), HKEY::default());
        unsafe { RegOpenKeyExW(root, PCWSTR(w.as_ptr()), None, KEY_READ | how, &mut k) }.ok().ok()?;
        Some(Key(k))
    }
    fn names(&self) -> Vec<String> {
        let mut out = vec![];
        loop {
            let mut b = [0u16; 256];
            let mut n = b.len() as u32;
            if unsafe { RegEnumKeyExW(self.0, out.len() as u32, Some(PWSTR(b.as_mut_ptr())), &mut n, None, None, None, None) } != ERROR_SUCCESS {
                return out;
            }
            out.push(String::from_utf16_lossy(&b[..n as usize]));
        }
    }
    fn text(&self, name: &str) -> Option<String> {
        let n = wide(name);
        let mut b = vec![0u16; 2048];
        let mut len = (b.len() * 2) as u32;
        unsafe { RegGetValueW(self.0, None, PCWSTR(n.as_ptr()), RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ, None, Some(b.as_mut_ptr() as *mut _), Some(&mut len)) }.ok().ok()?;
        Some(unwide(&b).trim().to_string()).filter(|s| !s.is_empty())
    }
    fn number(&self, name: &str) -> Option<u32> {
        let (n, mut v, mut len) = (wide(name), 0u32, 4u32);
        unsafe { RegGetValueW(self.0, None, PCWSTR(n.as_ptr()), RRF_RT_REG_DWORD, None, Some(&mut v as *mut _ as *mut _), Some(&mut len)) }.ok().ok()?;
        Some(v)
    }
}
impl Drop for Key {
    fn drop(&mut self) {
        unsafe {
            let _ = RegCloseKey(self.0);
        }
    }
}

/// 20260314 to 2026-03-14.
fn date(s: &str) -> Option<String> {
    let ok = s.len() == 8 && s.bytes().all(|b| b.is_ascii_digit()) && ("01"..="12").contains(&&s[4..6]);
    ok.then(|| format!("{}-{}-{}", &s[..4], &s[4..6], &s[6..]))
}

/// The file part of `"C:\App\app.exe",0`.
fn icon_file(s: &str) -> Option<String> {
    let s = s.trim();
    let s = match s.rsplit_once(',') {
        Some((file, n)) if n.trim().trim_start_matches('-').bytes().all(|b| b.is_ascii_digit()) => file,
        _ => s,
    };
    Some(s.trim().trim_matches('"').to_string()).filter(|s| Path::new(s).is_file())
}

fn desktop() -> Vec<Program> {
    let mut out: Vec<Program> = vec![];
    for (hive, root, how) in [("m64", HKEY_LOCAL_MACHINE, KEY_WOW64_64KEY), ("m32", HKEY_LOCAL_MACHINE, KEY_WOW64_32KEY), ("user", HKEY_CURRENT_USER, REG_SAM_FLAGS(0))] {
        let Some(k) = Key::open(root, KEY, how) else { continue };
        for sub in k.names() {
            let Some(e) = Key::open(root, &format!(r"{KEY}\{sub}"), how) else { continue };
            // The same rules as the list in Windows settings: parts of Windows, parts of other programs and updates are left out.
            let hidden = e.number("SystemComponent") == Some(1) || e.text("ParentKeyName").is_some() || e.text("ReleaseType").is_some_and(|t| t.contains("Update"));
            let (Some(name), false) = (e.text("DisplayName"), hidden) else { continue };
            let command = e.text("UninstallString").unwrap_or_default();
            if command.is_empty() && e.number("NoRemove") != Some(1) {
                continue;
            }
            let p = Program {
                id: format!("{hive}:{sub}"),
                publisher: e.text("Publisher").unwrap_or_default(),
                version: e.text("DisplayVersion").unwrap_or_default(),
                size: e.number("EstimatedSize").filter(|n| *n > 0).map(|n| n as u64 * 1024),
                installed: e.text("InstallDate").and_then(|d| date(&d)),
                folder: e.text("InstallLocation").map(|f| f.trim_matches('"').trim_end_matches('\\').to_string()).filter(|f| f.len() > 3 && Path::new(f).is_dir()),
                icon: e.text("DisplayIcon").and_then(|i| icon_file(&i)),
                removable: !command.is_empty() && e.number("NoRemove") != Some(1),
                command,
                name,
                ..Default::default()
            };
            if !out.iter().any(|o| o.name == p.name && o.version == p.version) {
                out.push(p);
            }
        }
    }
    out
}

fn packaged() -> windows::core::Result<Vec<Program>> {
    let mut out = vec![];
    for p in PackageManager::new()?.FindPackagesByUserSecurityIdWithPackageTypes(&HSTRING::new(), PackageTypes::Main)? {
        let take = || -> windows::core::Result<Option<Program>> {
            let kind = p.SignatureKind()?;
            let name = p.DisplayName()?.to_string();
            // Parts of Windows cannot be removed, and some have no readable name.
            if kind == PackageSignatureKind::System || p.IsFramework()? || name.is_empty() || name.starts_with("ms-resource") {
                return Ok(None);
            }
            let id = p.Id()?;
            let v = id.Version()?;
            let t = p.InstalledDate().map(|d| (d.UniversalTime / 10_000_000 - 11_644_473_600) / 86400).ok();
            Ok(Some(Program {
                id: format!("store:{}", id.FamilyName()?),
                name,
                publisher: p.PublisherDisplayName().map(|s| s.to_string()).unwrap_or_default(),
                version: format!("{}.{}.{}", v.Major, v.Minor, v.Build),
                installed: t.map(civil),
                folder: p.InstalledPath().map(|p| p.to_string()).ok(),
                store: true,
                removable: true,
                ..Default::default()
            }))
        };
        out.extend(take().ok().flatten());
    }
    Ok(out)
}

/// Days since 1970 to YYYY-MM-DD.
fn civil(days: i64) -> String {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let d = z.rem_euclid(146_097);
    let y = (d - d / 1460 + d / 36_524 - d / 146_096) / 365;
    let doy = d - (365 * y + y / 4 - y / 100);
    let m = (5 * doy + 2) / 153;
    let month = if m < 10 { m + 3 } else { m - 9 };
    format!("{:04}-{month:02}-{:02}", y + era * 400 + (month <= 2) as i64, doy - (153 * m + 2) / 5 + 1)
}

/// A name without its version: "Blender 5.2.1" and "Blender", "VLC media player" and "VLC media player (64-bit)".
pub fn plain(s: &str) -> String {
    s.to_lowercase().split(|c: char| c == '(' || c.is_whitespace()).filter(|w| !w.is_empty() && !w.starts_with(|c: char| c.is_ascii_digit()) && !matches!(w.trim_end_matches(')'), "x64" | "x86" | "64-bit" | "version")).map(String::from).collect::<Vec<_>>().join(" ")
}

/// Everything installed, without looking anything up in the Start menu.
pub fn installed() -> Vec<Program> {
    let mut all = desktop();
    all.extend(packaged().unwrap_or_default());
    all
}

/// The Start menu entry that opens a program: a Store app's own, one inside its folder, or one with its name.
fn entry<'a>(p: &Program, menu: &'a [InstalledApp]) -> Option<&'a InstalledApp> {
    let id = |a: &InstalledApp| a.target.trim_start_matches(r"shell:AppsFolder\").to_lowercase();
    if let Some(family) = p.id.strip_prefix("store:") {
        let start = format!("{}!", family.to_lowercase());
        return menu.iter().find(|a| id(a).starts_with(&start));
    }
    let want = plain(&p.name);
    let same = menu.iter().filter(|a| !a.title.to_lowercase().starts_with("uninstall")).find(|a| !want.is_empty() && plain(&a.title) == want);
    same.or_else(|| {
        // Known folders appear as their id, so compare from the part after it.
        let folder = p.folder.as_ref()?.to_lowercase();
        let tail: String = folder.rsplit('\\').next()?.into();
        menu.iter().find(|a| {
            let i = id(a);
            i.ends_with(".exe") && !i.contains("unins") && (i.starts_with(&format!("{folder}\\")) || (i.starts_with('{') && i.contains(&format!("\\{tail}\\"))))
        })
    })
}

#[tauri::command(async)]
pub fn programs_list() -> Res<Vec<Program>> {
    let menu = dock::apps_list()?;
    let mut all = installed();
    for p in &mut all {
        p.target = entry(p, &menu).map(|a| a.target.clone());
        // The Start menu's picture is the right one; an installer's is often a generic box.
        p.icon = p.target.clone().or(p.icon.take());
    }
    // Packages nothing in the Start menu belongs to are parts of other apps.
    all.retain(|p| !p.store || p.target.is_some());
    all.sort_by_key(|p| p.name.to_lowercase());
    Ok(all)
}

fn find(id: &str) -> Res<Program> {
    let all = if id.starts_with("store:") { packaged().map_err(err)? } else { desktop() };
    all.into_iter().find(|p| p.id == id).ok_or("That program is no longer installed.".into())
}

/// Adds up a program's folder, for the ones whose installer never said.
#[tauri::command(async)]
pub fn program_size(id: String) -> Res<Option<u64>> {
    Ok(find(&id)?.folder.and_then(|f| crate::storage::size_of(Path::new(&f))))
}

#[tauri::command(async)]
pub fn program_open(id: String) -> Res<()> {
    let p = find(&id)?;
    let menu = dock::apps_list()?;
    let a = entry(&p, &menu).ok_or("It has no entry in the Start menu.")?;
    if hands_off(&format!("open {}", a.title)) { Ok(()) } else { dock::open_uri(&a.target) }
}

#[tauri::command(async)]
pub fn program_folder(id: String) -> Res<()> {
    let f = find(&id)?.folder.ok_or("Its folder is not known.")?;
    if hands_off("reveal") { Ok(()) } else { crate::files::reveal(&PathBuf::from(f)) }
}

/// Splits an uninstall command into program and arguments. Many are written without quotes around spaces.
fn split(cmd: &str) -> (String, String) {
    let cmd = cmd.trim();
    if let Some(rest) = cmd.strip_prefix('"') {
        let (exe, args) = rest.split_once('"').unwrap_or((rest, ""));
        return (exe.into(), args.trim().into());
    }
    let low = cmd.to_ascii_lowercase();
    let mut from = 0;
    while let Some(i) = low[from..].find(".exe") {
        let end = from + i + 4;
        // The first that exists, or a bare name Windows will find itself.
        if (!cmd[..end].contains('\\') || Path::new(&cmd[..end]).is_file()) && cmd[end..].chars().next().is_none_or(char::is_whitespace) {
            return (cmd[..end].into(), cmd[end..].trim().into());
        }
        from = end;
    }
    let (exe, args) = cmd.split_once(' ').unwrap_or((cmd, ""));
    (exe.into(), args.trim().into())
}

/// Starts the program's own uninstaller, which asks before it does anything. Windows asks for permission if needed.
#[tauri::command(async)]
pub fn program_uninstall(app: AppHandle, store: State<Store>, id: String) -> Res<()> {
    let p = find(&id)?;
    if p.store {
        return crate::quick::windows_page("apps".into());
    }
    if !p.removable {
        return Err("This program cannot be removed.".into());
    }
    let (exe, args) = split(&p.command);
    // Windows Installer entries often point at "change" instead of "remove".
    let args = if exe.to_ascii_lowercase().contains("msiexec") { args.replacen("/I{", "/X{", 1) } else { args };
    crate::leftovers::remember(&app, &store, &p)?;
    if hands_off(&format!("uninstall {}", p.name)) {
        return Ok(());
    }
    let _com = Com::new();
    let (e, a) = (wide(&exe), wide(&args));
    let r = unsafe { ShellExecuteW(None, None, PCWSTR(e.as_ptr()), PCWSTR(a.as_ptr()), None, SW_SHOWNORMAL) };
    match r.0 as usize {
        n if n > 32 => Ok(()),
        // The user said no to Windows' permission question.
        5 => Ok(()),
        _ => Err("Its uninstaller could not be started. It may already be gone.".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn uninstall_commands_are_split() {
        assert_eq!(split(r#""C:\Program Files\App\unins000.exe" /SILENT"#), (r"C:\Program Files\App\unins000.exe".into(), "/SILENT".into()));
        assert_eq!(split("MsiExec.exe /X{1234}"), ("MsiExec.exe".into(), "/X{1234}".into()));
        assert_eq!(split(r"C:\Windows\explorer.exe --remove me"), (r"C:\Windows\explorer.exe".into(), "--remove me".into()));
    }
    #[test]
    fn dates_and_icons() {
        assert_eq!(date("20260314").as_deref(), Some("2026-03-14"));
        assert_eq!(date("14/03/26"), None);
        assert_eq!(civil(0), "1970-01-01");
        assert_eq!(civil(20_819), "2027-01-01");
        assert_eq!(icon_file(r#""C:\Windows\explorer.exe",0"#).as_deref(), Some(r"C:\Windows\explorer.exe"));
        assert_eq!(icon_file(r"C:\nope.exe"), None);
    }
    #[test]
    fn programs_find_their_start_menu_entry() {
        let menu: Vec<_> = [("Uninstall Blender", r"C:\b\unins.exe"), ("Blender 5.2", r"{6D809377}\Blender Foundation\Blender 5.2\blender-launcher.exe"), ("Spotify", "SpotifyAB.SpotifyMusic_zpd!Spotify"), ("Tool", r"c:\tools\thing\run.exe")].into_iter().map(|(t, i)| InstalledApp { title: t.into(), target: format!(r"shell:AppsFolder\{i}") }).collect();
        let p = |id: &str, name: &str, folder: Option<&str>| Program { id: id.into(), name: name.into(), folder: folder.map(String::from), ..Default::default() };
        let hit = |p: &Program| entry(p, &menu).map(|a| a.title.as_str());
        assert_eq!(hit(&p("m64:x", "blender 5.2.1 (64-bit)", None)), Some("Blender 5.2"));
        assert_eq!(hit(&p("store:SpotifyAB.SpotifyMusic_zpd", "Spotify Music", None)), Some("Spotify"));
        assert_eq!(hit(&p("user:x", "Another name", Some(r"C:\Tools\Thing"))), Some("Tool"));
        assert_eq!(hit(&p("user:x", "Unknown", None)), None);
    }
    /// The real list. Prints counts only.
    #[test]
    #[ignore]
    fn real_list() {
        let t = std::time::Instant::now();
        let l = programs_list().unwrap();
        let n = |f: &dyn Fn(&&Program) -> bool| l.iter().filter(f).count();
        println!("{} programs, {} store, {} open, {} sized, {} dated, {} foldered, {} icons, {:?}", l.len(), n(&|p| p.store), n(&|p| p.target.is_some()), n(&|p| p.size.is_some()), n(&|p| p.installed.is_some()), n(&|p| p.folder.is_some()), n(&|p| p.icon.is_some()), t.elapsed());
        assert!(!l.is_empty());
    }
}
