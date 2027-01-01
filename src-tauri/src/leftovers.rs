//! What a program left behind. Only programs uninstalled from AURA are looked for, and only folders carrying exactly
//! their name: guessing from every folder on the PC would offer up saved games and settings that are still wanted.
//! Nothing is deleted. Chosen folders go to the Recycle Bin.

use crate::monitors::{hash, wide};
use crate::programs::{self, Program};
use crate::store::{err, Res, Store};
use crate::system::hands_off;
use crate::wallpaper::Com;
use crate::{files, storage};
use serde::Serialize;
use serde_json::json;
use std::os::windows::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;
use tauri::{AppHandle, Emitter, State};
use windows::core::PCWSTR;
use windows::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;
use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL};
use windows::Win32::UI::Shell::*;

#[derive(Serialize, Debug, PartialEq)]
pub struct Place {
    path: String,
    size: u64,
    /// Last change to the folder itself. Unix time in ms.
    at: u64,
}

#[derive(Serialize, Debug)]
pub struct Removed {
    id: String,
    name: String,
    /// Still in the list of installed programs, so there is nothing to clear up yet.
    installed: bool,
    places: Vec<Place>,
}

/// Remembers a program when its uninstaller is started, because afterwards nothing says what it was called.
pub fn remember(app: &AppHandle, store: &Store, p: &Program) -> Res<()> {
    store.put_record("removed", &format!("removed-{}", hash(&p.name)), &json!({ "name": p.name, "publisher": p.publisher, "folder": p.folder }))?;
    app.emit("records:changed", "removed").map_err(err)
}

/// Where programs keep their files for one user or for everyone.
fn roots() -> Vec<PathBuf> {
    if let Some(r) = std::env::var_os("AURA_LEFT_ROOT").filter(|_| cfg!(debug_assertions)) {
        return vec![r.into()];
    }
    ["LOCALAPPDATA", "APPDATA", "ProgramData"].iter().filter_map(|k| std::env::var_os(k).map(PathBuf::from)).collect()
}

/// A company name as it is used for folders: "Example Software, Inc." is "example software".
fn company(s: &str) -> String {
    let words = s.to_lowercase();
    let words: Vec<_> = words.split([' ', ',', '.']).filter(|w| !matches!(*w, "" | "inc" | "llc" | "ltd" | "gmbh" | "corp" | "corporation" | "limited" | "co" | "company" | "the" | "ab" | "sa" | "srl" | "bv")).collect();
    words.join(" ")
}

/// Real folders only. A link would lead to files somewhere else.
fn folders(p: &Path) -> Vec<(PathBuf, String)> {
    let Ok(list) = std::fs::read_dir(p) else { return vec![] };
    list.flatten()
        .filter(|e| e.metadata().is_ok_and(|m| m.is_dir() && m.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT.0 == 0))
        .filter_map(|e| Some((e.path(), programs::plain(&e.file_name().into_string().ok()?))))
        .collect()
}

/// Folders named after the program, or after its maker with the program inside. `kept` are folders of programs that are
/// still installed.
fn look(roots: &[PathBuf], name: &str, publisher: &str, folder: Option<&str>, kept: &[String]) -> Vec<PathBuf> {
    let want = programs::plain(name);
    let maker = company(publisher);
    // Too short, or a folder many programs share.
    if want.chars().count() < 3 || want == maker || matches!(want.as_str(), "microsoft" | "windows" | "packages" | "programs" | "temp" | "google" | "adobe" | "common files" | "package cache") {
        return vec![];
    }
    let mut out = vec![];
    for root in roots {
        for (p, n) in folders(root) {
            if n == want {
                out.push(p);
            } else if want.starts_with(&format!("{n} ")) || (!maker.is_empty() && n == maker) {
                out.extend(folders(&p).into_iter().filter(|(_, c)| *c == want || format!("{n} {c}") == want).map(|(p, _)| p));
            }
        }
    }
    // Where it was installed, unless that is a folder it shared, such as D:\Games.
    out.extend(folder.map(PathBuf::from).filter(|f| f.is_dir() && f.components().count() > 2 && f.file_name().is_some_and(|n| programs::plain(&n.to_string_lossy()) == want)));
    let low = |p: &Path| p.to_string_lossy().trim_end_matches('\\').to_lowercase();
    out.retain(|p| {
        let p = low(p);
        !kept.iter().any(|k| { let k = k.to_lowercase(); k == p || k.starts_with(&format!("{p}\\")) || p.starts_with(&format!("{k}\\")) })
    });
    out.sort();
    out.dedup_by_key(|p| low(p));
    out
}

fn find(store: &Store) -> Res<Vec<(Removed, Option<String>)>> {
    let gone = store.records("removed")?;
    if gone.is_empty() {
        return Ok(vec![]);
    }
    let now = programs::installed();
    let kept: Vec<String> = now.iter().filter_map(|p| p.folder.clone()).collect();
    let text = |r: &serde_json::Value, k: &str| r[k].as_str().map(String::from);
    Ok(gone
        .iter()
        .filter_map(|r| {
            let name = text(r, "name")?;
            let folder = text(r, "folder");
            let installed = now.iter().any(|p| programs::plain(&p.name) == programs::plain(&name));
            let found = if installed { vec![] } else { look(&roots(), &name, &text(r, "publisher").unwrap_or_default(), folder.as_deref(), &kept) };
            let places = found
                .iter()
                .map(|p| Place {
                    path: p.to_string_lossy().into(),
                    size: storage::size_of(p).unwrap_or(0),
                    at: std::fs::metadata(p).and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64),
                })
                .collect();
            Some((Removed { id: text(r, "id")?, name, installed, places }, folder))
        })
        .collect())
}

#[tauri::command(async)]
pub fn leftovers_list(store: State<Store>) -> Res<Vec<Removed>> {
    Ok(find(&store)?.into_iter().map(|r| r.0).collect())
}

/// The path must be one that looking again right now still turns up.
fn known(store: &Store, path: &str) -> Res<PathBuf> {
    let all = find(store)?;
    all.iter().flat_map(|(r, _)| &r.places).find(|p| p.path == path).map(|p| PathBuf::from(&p.path)).ok_or("That folder is no longer there, or belongs to a program that is installed.".into())
}

#[tauri::command(async)]
pub fn leftovers_reveal(store: State<Store>, path: String) -> Res<()> {
    let p = known(&store, &path)?;
    if hands_off("reveal leftover") { Ok(()) } else { files::reveal(&p) }
}

#[tauri::command(async)]
pub fn leftovers_bin(store: State<Store>, path: String) -> Res<()> {
    let p = known(&store, &path)?;
    if hands_off("recycle leftover") {
        return Ok(());
    }
    recycle(&p)
}

/// To the Recycle Bin, as File Explorer does it. If something cannot go there Windows asks before deleting it for good.
fn recycle(p: &Path) -> Res<()> {
    let _com = Com::new();
    let w = wide(&p.to_string_lossy());
    unsafe {
        let op: IFileOperation = CoCreateInstance(&FileOperation, None, CLSCTX_ALL).map_err(err)?;
        op.SetOperationFlags(FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_WANTNUKEWARNING | FOFX_RECYCLEONDELETE | FOFX_ADDUNDORECORD).map_err(err)?;
        let item: IShellItem = SHCreateItemFromParsingName(PCWSTR(w.as_ptr()), None).map_err(err)?;
        op.DeleteItem(&item, None).map_err(err)?;
        op.PerformOperations().map_err(|_| "Windows could not move that folder. A program may still be using it.")?;
        if op.GetAnyOperationsAborted().is_ok_and(|a| a.as_bool()) || p.exists() {
            return Err("Not everything was moved. A program may still be using it.".into());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn tree(tag: &str, dirs: &[&str]) -> PathBuf {
        let d = std::env::current_dir().unwrap().join("target").join(format!("left-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        dirs.iter().for_each(|x| std::fs::create_dir_all(d.join(x)).unwrap());
        d
    }
    #[test]
    fn only_folders_with_exactly_its_name() {
        let d = tree("look", &["Example Player", "Example Player Saves", "Example", r"Example\Player", r"Example\Other", r"Maker\Example Player", r"Maker\Example Editor", r"Other\Example Player", "Player", "Microsoft"]);
        let found = |name: &str, by: &str, kept: &[String]| look(&[d.clone()], name, by, None, kept).iter().map(|p| p.strip_prefix(&d).unwrap().to_string_lossy().into_owned()).collect::<Vec<_>>();
        assert_eq!(found("Example Player 5.2 (64-bit)", "Maker, Inc.", &[]), [r"Example\Player", "Example Player", r"Maker\Example Player"]);
        // Never the maker's own folder, a shared one, or something too short to be sure of.
        assert!(found("Maker", "Maker Inc", &[]).is_empty() && found("Microsoft", "", &[]).is_empty() && found("Ab", "", &[]).is_empty() && found("", "", &[]).is_empty());
        // Nor one an installed program lives in.
        assert_eq!(found("Example Player", "", &[d.join(r"Example Player\app").to_string_lossy().into()]), [r"Example\Player"]);
        // Where it was installed counts only when that folder is its own.
        let at = |f: &str| look(&[], "Example Player", "", Some(&d.join(f).to_string_lossy()), &[]).len();
        assert_eq!((at("Example Player"), at("Other"), at("gone")), (1, 0, 0));
        std::fs::remove_dir_all(d).unwrap();
    }
    /// Puts one scratch folder in the real Recycle Bin, then takes out only that.
    #[test]
    #[ignore]
    fn goes_to_the_recycle_bin() {
        let d = tree("bin", &["gone"]);
        let p = d.join("gone");
        std::fs::write(p.join("save.txt"), "keep me").unwrap();
        recycle(&p).unwrap();
        assert!(!p.exists());
        let drive = d.components().next().unwrap().as_os_str().to_string_lossy().into_owned();
        let want: Vec<u8> = p.to_string_lossy().encode_utf16().flat_map(u16::to_le_bytes).collect();
        let mut hits = vec![];
        for user in std::fs::read_dir(format!(r"{drive}\$Recycle.Bin")).unwrap().flatten() {
            for e in std::fs::read_dir(user.path()).into_iter().flatten().flatten() {
                let n = e.file_name().into_string().unwrap();
                if n.starts_with("$I") && std::fs::read(e.path()).is_ok_and(|b| b.windows(want.len()).any(|w| w == want)) {
                    hits.push((e.path(), user.path().join(n.replacen("$I", "$R", 1))));
                }
            }
        }
        assert_eq!(hits.len(), 1);
        assert_eq!(std::fs::read_to_string(hits[0].1.join("save.txt")).unwrap(), "keep me");
        std::fs::remove_dir_all(&hits[0].1).unwrap();
        std::fs::remove_file(&hits[0].0).unwrap();
        std::fs::remove_dir_all(d).unwrap();
    }
}
