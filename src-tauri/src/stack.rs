//! Folders on the dock that open as a stack. A page names a pinned folder and a file in it, so it can reach nothing
//! that was not pinned. Files are only listed, opened or copied out, never changed.

use crate::dock;
use crate::monitors::wide;
use crate::store::{Res, Store};
use crate::system::hands_off;
use crate::{files, shelf};
use serde::Serialize;
use std::os::windows::fs::MetadataExt;
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;
use tauri::{AppHandle, State, WebviewWindow};
use windows::core::PCWSTR;
use windows::Win32::UI::Shell::StrCmpLogicalW;
use windows::Win32::Storage::FileSystem::{FILE_ATTRIBUTE_HIDDEN, FILE_ATTRIBUTE_SYSTEM};

/// More than this is quicker to look through in File Explorer.
const MOST: usize = 60;

#[derive(Serialize, Debug)]
pub struct File {
    name: String,
    dir: bool,
    size: u64,
    /// When it arrived here or last changed, whichever is later. Unix time in ms.
    at: u64,
}

#[derive(Serialize, Debug)]
pub struct Stack {
    files: Vec<File>,
    total: usize,
}

fn pinned(store: &Store, id: &str) -> Res<PathBuf> {
    let items = store.get("/dock/items");
    let it = items.as_array().and_then(|a| a.iter().find(|i| i["id"] == id && i["kind"] == "path"));
    it.and_then(|i| i["target"].as_str()).map(PathBuf::from).ok_or("That is no longer on the dock.".into())
}

fn inside(folder: &Path, name: &str) -> Res<PathBuf> {
    let mut parts = Path::new(name).components();
    match (parts.next(), parts.next()) {
        // A colon would name a hidden stream of a file rather than a file.
        (Some(Component::Normal(n)), None) if n == name && !name.contains(':') => Ok(folder.join(n)),
        _ => Err("That is not a file in this folder.".into()),
    }
}

fn file(store: &Store, id: &str, name: &str) -> Res<PathBuf> {
    let p = inside(&pinned(store, id)?, name)?;
    if p.exists() { Ok(p) } else { Err("That file has been moved or deleted.".into()) }
}

fn read(folder: &Path, by_name: bool) -> Res<Stack> {
    let ms = |t: std::io::Result<std::time::SystemTime>| t.ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64);
    let mut files: Vec<File> = std::fs::read_dir(folder)
        .map_err(|_| "Windows could not read that folder.")?
        .flatten()
        .filter_map(|e| {
            let m = e.metadata().ok()?;
            if m.file_attributes() & (FILE_ATTRIBUTE_HIDDEN.0 | FILE_ATTRIBUTE_SYSTEM.0) != 0 {
                return None;
            }
            Some(File { name: e.file_name().into_string().ok()?, dir: m.is_dir(), size: m.len(), at: ms(m.created()).max(ms(m.modified())) })
        })
        .collect();
    if by_name {
        // As File Explorer does: folders first, and 2 before 10.
        let w = |f: &File| wide(&f.name);
        files.sort_by(|a, b| b.dir.cmp(&a.dir).then_with(|| unsafe { StrCmpLogicalW(PCWSTR(w(a).as_ptr()), PCWSTR(w(b).as_ptr())) }.cmp(&0)));
    } else {
        files.sort_by_key(|f| std::cmp::Reverse(f.at));
    }
    let total = files.len();
    files.truncate(MOST);
    Ok(Stack { files, total })
}

/// What is in a pinned folder, or nothing when the pinned item is not a folder.
#[tauri::command(async)]
pub fn stack_list(store: State<Store>, id: String, sort: String) -> Res<Option<Stack>> {
    let p = pinned(&store, &id)?;
    if p.is_dir() { read(&p, sort == "name").map(Some) } else { Ok(None) }
}

#[tauri::command(async)]
pub fn stack_open(store: State<Store>, id: String, name: String, reveal: bool) -> Res<()> {
    let p = file(&store, &id, &name)?;
    if hands_off(&format!("{} from stack", if reveal { "reveal" } else { "open" })) {
        return Ok(());
    }
    if reveal { files::reveal(&p) } else { dock::open_uri(&p.to_string_lossy()) }
}

#[tauri::command(async)]
pub fn stack_picture(app: AppHandle, store: State<Store>, id: String, name: String) -> Res<String> {
    shelf::picture(&app, &file(&store, &id, &name)?)
}

#[tauri::command(async)]
pub fn stack_drag(window: WebviewWindow, store: State<Store>, id: String, name: String) -> Res<()> {
    shelf::drag(window, vec![file(&store, &id, &name)?])
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn names_cannot_leave_the_folder() {
        let f = Path::new(r"D:\Pinned");
        assert_eq!(inside(f, "a b.txt").unwrap(), Path::new(r"D:\Pinned\a b.txt"));
        for bad in ["", ".", "..", r"..\x", r"a\b", "a/b", r"C:\Windows", "C:x", r"\x", r"\\server\share", "a.txt:hidden", "a/"] {
            assert!(inside(f, bad).is_err(), "{bad}");
        }
    }
    #[test]
    fn lists_newest_first_or_by_name_without_hidden_files() {
        let d = std::env::temp_dir().join(format!("aura-stack-{}", std::process::id()));
        std::fs::create_dir_all(d.join("zoo")).unwrap();
        for (n, age) in [("a 10.txt", 50), ("a 2.txt", 10)] {
            let f = std::fs::File::create(d.join(n)).unwrap();
            f.set_modified(std::time::SystemTime::now() + std::time::Duration::from_secs(100 - age)).unwrap();
        }
        std::fs::write(d.join("secret"), "").unwrap();
        std::process::Command::new("attrib").arg("+h").arg(d.join("secret")).status().unwrap();
        let names = |by| read(&d, by).unwrap().files.into_iter().map(|f| f.name).collect::<Vec<_>>();
        assert_eq!(names(false), ["a 2.txt", "a 10.txt", "zoo"]);
        assert_eq!(names(true), ["zoo", "a 2.txt", "a 10.txt"]);
        assert_eq!(read(&d, true).unwrap().total, 3);
        std::fs::remove_dir_all(d).unwrap();
    }
}
