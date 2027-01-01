//! The file shelf: a place to put files you need again soon. It remembers where they are and never moves, copies or
//! deletes them. Also the titles of pages on the reading list.

use crate::dock;
use crate::wallpaper::Com;
use crate::store::{err, Res, Store};
use crate::system::hands_off;
use crate::{files, http, monitors, pictures};
use serde::Serialize;
use serde_json::{json, Value};
use std::os::windows::fs::MetadataExt;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use windows::Win32::Storage::FileSystem::{FILE_ATTRIBUTE_OFFLINE, FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS, FILE_ATTRIBUTE_RECALL_ON_OPEN};
use windows::Win32::System::Com::{CoTaskMemFree, IDataObject};
use windows::Win32::System::Ole::{DROPEFFECT_COPY, DROPEFFECT_LINK};
use windows::Win32::UI::Shell::Common::ITEMIDLIST;
use windows::Win32::UI::Shell::*;

#[derive(Serialize)]
pub struct Item {
    id: String,
    name: String,
    folder: String,
    dir: bool,
    size: u64,
    /// Gone, or on a drive that is not connected.
    missing: bool,
}

fn path(store: &Store, kind: &str, id: &str) -> Res<PathBuf> {
    store.records(kind)?.into_iter().find(|r| r["id"] == id).and_then(|r| r["path"].as_str().map(PathBuf::from)).ok_or("That is no longer on the shelf.".into())
}

pub fn list(store: &Store) -> Res<Vec<Item>> {
    let one = |r: Value| {
        let p = PathBuf::from(r["path"].as_str()?);
        let m = std::fs::metadata(&p).ok();
        Some(Item {
            id: r["id"].as_str()?.into(),
            name: p.file_name().map_or_else(|| p.to_string_lossy().into(), |n| n.to_string_lossy().into()),
            folder: p.parent().map(|d| d.to_string_lossy().into()).unwrap_or_default(),
            dir: m.as_ref().is_some_and(|m| m.is_dir()),
            size: m.as_ref().filter(|m| m.is_file()).map_or(0, |m| m.len()),
            missing: m.is_none(),
        })
    };
    Ok(store.records("shelf")?.into_iter().filter_map(one).collect())
}

#[tauri::command(async)]
pub fn shelf_list(store: State<Store>) -> Res<Vec<Item>> {
    list(&store)
}

#[tauri::command(async)]
pub fn shelf_add(app: AppHandle, store: State<Store>, paths: Vec<String>) -> Res<()> {
    for p in paths.into_iter().filter(|p| Path::new(p).is_absolute() && Path::new(p).exists()) {
        // The same file twice is the same entry.
        store.put_record("shelf", &monitors::hash(&p.to_lowercase()), &json!({ "path": p }))?;
    }
    app.emit("records:changed", "shelf").map_err(err)
}

/// Opens or shows something on the shelf, or a recording. Pages name it by its entry, so they cannot open anything else.
#[tauri::command(async)]
pub fn shelf_do(store: State<Store>, kind: String, id: String, action: String) -> Res<()> {
    let kind = if kind == "recording" { "recording" } else { "shelf" };
    let p = path(&store, kind, &id)?;
    if !p.exists() {
        return Err("That file has been moved or deleted.".into());
    }
    if hands_off(&format!("{action} from {kind}")) {
        return Ok(());
    }
    if action == "reveal" { files::reveal(&p) } else { dock::open_uri(&p.to_string_lossy()) }
}

/// A picture of the file as File Explorer shows it.
#[tauri::command(async)]
pub fn shelf_picture(app: AppHandle, store: State<Store>, kind: String, id: String) -> Res<String> {
    picture(&app, &path(&store, if kind == "recording" { "recording" } else { "shelf" }, &id)?)
}

pub fn picture(app: &AppHandle, p: &Path) -> Res<String> {
    let m = std::fs::metadata(p).map_err(err)?;
    let dir = app.path().app_local_data_dir().map_err(err)?.join("previews");
    std::fs::create_dir_all(&dir).map_err(err)?;
    let out = dir.join(format!("{}.png", monitors::hash(&format!("{}{:?}", p.display(), m.modified().ok()))));
    if !out.exists() {
        let _com = Com::new();
        // A file that only exists online would be downloaded for its preview, so it gets its plain icon.
        let online = m.file_attributes() & (FILE_ATTRIBUTE_OFFLINE.0 | FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS.0 | FILE_ATTRIBUTE_RECALL_ON_OPEN.0) != 0;
        let how = if online { SIIGBF_ICONONLY | SIIGBF_BIGGERSIZEOK } else { SIIGBF_BIGGERSIZEOK };
        unsafe { dock::extract_icon(&p.to_string_lossy(), 256, how) }?.save(&out).map_err(err)?;
    }
    Ok(out.to_string_lossy().into())
}

/// Lets go of files into another program, as File Explorer would. Only copying or linking is offered, so the
/// original always stays. Called while the mouse button is down; returns once it is released.
#[tauri::command(async)]
pub fn shelf_drag(window: WebviewWindow, store: State<Store>, ids: Vec<String>) -> Res<()> {
    let paths: Vec<PathBuf> = ids.iter().filter_map(|i| path(&store, "shelf", i).ok()).filter(|p| p.exists()).collect();
    if paths.is_empty() {
        return Err("That file has been moved or deleted.".into());
    }
    drag(window, paths)
}

pub fn drag(window: WebviewWindow, paths: Vec<PathBuf>) -> Res<()> {
    if hands_off(&format!("drag {}", paths.len())) {
        return Ok(());
    }
    let w = window.clone();
    // Dragging belongs to the thread that owns the window.
    window.run_on_main_thread(move || {
        let go = || -> windows::core::Result<()> {
            let data = bundle(&paths)?;
            let hwnd = w.hwnd().ok();
            unsafe { SHDoDragDrop(hwnd, &data, None, DROPEFFECT_COPY | DROPEFFECT_LINK) }.map(|_| ())
        };
        if let Err(e) = go() {
            eprintln!("[shelf] {e}");
        }
    })
    .map_err(err)
}

fn bundle(paths: &[PathBuf]) -> windows::core::Result<IDataObject> {
    unsafe {
        let ids: Vec<*mut ITEMIDLIST> = paths.iter().map(|p| ILCreateFromPathW(windows::core::PCWSTR(monitors::wide(&p.to_string_lossy()).as_ptr()))).filter(|p| !p.is_null()).collect();
        let list: Vec<*const ITEMIDLIST> = ids.iter().map(|p| *p as *const _).collect();
        let r = SHCreateShellItemArrayFromIDLists(&list).and_then(|a| a.BindToHandler(None, &BHID_DataObject));
        ids.iter().for_each(|p| CoTaskMemFree(Some(*p as *const _)));
        r
    }
}

/// The title a page gives itself, for the reading list.
#[tauri::command(async)]
pub fn link_title(url: String) -> Res<String> {
    let mut all = vec![];
    // The title is near the top, so the rest is not fetched.
    let r = http::stream(&url, |piece, _, _| {
        all.extend_from_slice(piece);
        Ok(all.len() < 300_000 && pictures::title(&String::from_utf8_lossy(&all)).is_none())
    });
    pictures::title(&String::from_utf8_lossy(&all)).ok_or_else(|| r.err().unwrap_or("That page has no title.".into()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::Win32::System::Com::{DVASPECT_CONTENT, FORMATETC, TYMED_HGLOBAL};
    #[test]
    fn files_travel_as_files() {
        let _com = Com::new();
        let d = bundle(&[PathBuf::from(r"C:\Windows\explorer.exe"), PathBuf::from(r"C:\Windows\notepad.exe")]).unwrap();
        let f = FORMATETC { cfFormat: 15, ptd: std::ptr::null_mut(), dwAspect: DVASPECT_CONTENT.0, lindex: -1, tymed: TYMED_HGLOBAL.0 as u32 };
        unsafe {
            let m = d.GetData(&f).unwrap();
            let n = DragQueryFileW(HDROP(m.u.hGlobal.0), u32::MAX, None);
            assert_eq!(n, 2);
        }
    }
}
