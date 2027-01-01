//! Drives, what fills them, and cleaning up leftovers. Looking never changes anything, and the only files AURA
//! deletes are old ones inside Windows' own temporary and crash report folders.

use crate::monitors::{unwide, wide};
use crate::store::{err, Res};
use parking_lot::{Condvar, Mutex};
use serde::Serialize;
use std::cmp::Reverse;
use std::collections::{BinaryHeap, HashMap};
use std::os::windows::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime};
use tauri::{AppHandle, Emitter, Manager, State};
use windows::core::PCWSTR;
use windows::Win32::Storage::FileSystem::*;
use windows::Win32::System::Threading::{GetCurrentThread, SetThreadPriority, THREAD_MODE_BACKGROUND_BEGIN};
use windows::Win32::UI::Shell::{SHQueryRecycleBinW, SHQUERYRBINFO};

#[derive(Serialize)]
pub struct Drive {
    path: String,
    name: String,
    /// `disk`, `removable`, `network` or `optical`.
    kind: &'static str,
    format: String,
    total: u64,
    free: u64,
    /// The drive Windows is on.
    system: bool,
}

#[tauri::command(async)]
pub fn storage_drives() -> Vec<Drive> {
    let home = std::env::var("SystemDrive").unwrap_or("C:".into());
    let mut out = vec![];
    unsafe {
        let bits = GetLogicalDrives();
        for i in (0..26).filter(|i| bits & (1 << i) != 0) {
            let path = format!("{}:\\", (b'A' + i as u8) as char);
            let w = wide(&path);
            let p = PCWSTR(w.as_ptr());
            let kind = match GetDriveTypeW(p) {
                2 => "removable",
                3 => "disk",
                4 => "network",
                5 => "optical",
                _ => continue,
            };
            let (mut total, mut free) = (0, 0);
            // Empty card readers and disconnected shares have no size.
            if GetDiskFreeSpaceExW(p, None, Some(&mut total), Some(&mut free)).is_err() || total == 0 {
                continue;
            }
            let (mut name, mut format) = ([0u16; 64], [0u16; 32]);
            let _ = GetVolumeInformationW(p, Some(&mut name), None, None, None, Some(&mut format));
            out.push(Drive { system: path.starts_with(&home), path, name: unwide(&name), kind, format: unwide(&format), total, free });
        }
    }
    out
}

// Looking inside a folder ------------------------------------------------------------------------------------

struct Node {
    name: Box<str>,
    parent: u32,
    size: u64,
    files: u64,
}
#[derive(Serialize, Clone)]
pub struct Big {
    path: String,
    size: u64,
    modified: i64,
}
const KINDS: [&str; 7] = ["other", "apps", "pictures", "videos", "music", "documents", "archives"];
fn kind_of(name: &str) -> usize {
    let ext = name.rsplit_once('.').map(|e| e.1.to_ascii_lowercase()).unwrap_or_default();
    match ext.as_str() {
        "exe" | "dll" | "sys" | "msi" | "msix" | "pak" | "bin" | "dat" | "ucas" | "utoc" | "vpk" | "jar" | "lib" | "pdb" | "node" | "asar" => 1,
        "jpg" | "jpeg" | "png" | "gif" | "webp" | "bmp" | "heic" | "avif" | "tif" | "tiff" | "svg" | "psd" | "raw" | "cr2" | "cr3" | "nef" | "arw" | "dng" | "blend" => 2,
        "mp4" | "mkv" | "mov" | "avi" | "webm" | "wmv" | "m4v" | "ts" | "flv" | "mpg" => 3,
        "mp3" | "flac" | "wav" | "m4a" | "aac" | "ogg" | "opus" | "wma" | "flp" | "als" => 4,
        "pdf" | "doc" | "docx" | "xls" | "xlsx" | "ppt" | "pptx" | "txt" | "md" | "csv" | "odt" | "epub" | "rtf" => 5,
        "zip" | "rar" | "7z" | "gz" | "tar" | "xz" | "iso" | "img" | "cab" | "vhdx" | "vdi" | "vmdk" => 6,
        _ => 0,
    }
}

struct Found {
    root: PathBuf,
    nodes: Vec<Node>,
    kids: Vec<Vec<u32>>,
    big: Vec<Big>,
    kinds: [u64; 7],
    /// Folders Windows would not open.
    closed: u64,
}
impl Found {
    fn path(&self, mut i: u32) -> PathBuf {
        let mut parts = vec![];
        while i != 0 {
            parts.push(&*self.nodes[i as usize].name);
            i = self.nodes[i as usize].parent;
        }
        let mut p = self.root.clone();
        p.extend(parts.into_iter().rev());
        p
    }
}

#[derive(Default)]
struct Todo {
    list: Vec<(u32, PathBuf)>,
    busy: usize,
}
const KEEP: usize = 200;

/// Adds up every folder below `root`. Links are not followed, and files that live only in the cloud count as nothing.
fn walk(root: &Path, stop: &AtomicBool, mut progress: impl FnMut(u64, u64) + Send, low: bool) -> Option<Found> {
    let nodes = Mutex::new(vec![Node { name: "".into(), parent: 0, size: 0, files: 0 }]);
    let todo = (Mutex::new(Todo { list: vec![(0, root.to_path_buf())], busy: 0 }), Condvar::new());
    let (files, size, closed) = (AtomicU64::new(0), AtomicU64::new(0), AtomicU64::new(0));
    let big: Mutex<BinaryHeap<Reverse<(u64, i64, String)>>> = Default::default();
    let least = AtomicU64::new(1 << 20);
    let kinds: [AtomicU64; 7] = Default::default();
    let work = || {
        if low {
            unsafe {
                let _ = SetThreadPriority(GetCurrentThread(), THREAD_MODE_BACKGROUND_BEGIN);
            }
        }
        loop {
            let (at, dir) = {
                let mut t = todo.0.lock();
                loop {
                    if stop.load(Ordering::Relaxed) {
                        todo.1.notify_all();
                        return;
                    }
                    if let Some(next) = t.list.pop() {
                        t.busy += 1;
                        break next;
                    }
                    if t.busy == 0 {
                        todo.1.notify_all();
                        return;
                    }
                    todo.1.wait(&mut t);
                }
            };
            let (mut own, mut count, mut inner) = (0u64, 0u64, vec![]);
            match std::fs::read_dir(&dir) {
                Err(_) => drop(closed.fetch_add(1, Ordering::Relaxed)),
                Ok(list) => {
                    for e in list.flatten() {
                        // Both come with the listing, so nothing is opened.
                        let (Ok(t), Ok(m)) = (e.file_type(), e.metadata()) else { continue };
                        if t.is_symlink() {
                            continue;
                        }
                        if t.is_dir() {
                            inner.push((e.file_name().to_string_lossy().into_owned(), e.path()));
                            continue;
                        }
                        count += 1;
                        if m.file_attributes() & (FILE_ATTRIBUTE_OFFLINE.0 | FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS.0) != 0 {
                            continue;
                        }
                        let n = m.len();
                        own += n;
                        let name = e.file_name();
                        kinds[kind_of(&name.to_string_lossy())].fetch_add(n, Ordering::Relaxed);
                        if n > least.load(Ordering::Relaxed) {
                            let mut b = big.lock();
                            b.push(Reverse((n, millis(m.modified().ok()), e.path().to_string_lossy().into_owned())));
                            if b.len() > KEEP {
                                b.pop();
                                least.store(b.peek().map_or(0, |x| x.0 .0), Ordering::Relaxed);
                            }
                        }
                    }
                }
            }
            files.fetch_add(count, Ordering::Relaxed);
            size.fetch_add(own, Ordering::Relaxed);
            let first = {
                let mut all = nodes.lock();
                let n = &mut all[at as usize];
                (n.size, n.files) = (own, count);
                let first = all.len() as u32;
                all.extend(inner.iter().map(|(name, _)| Node { name: name.as_str().into(), parent: at, size: 0, files: 0 }));
                first
            };
            let mut t = todo.0.lock();
            t.list.extend(inner.into_iter().enumerate().map(|(i, (_, p))| (first + i as u32, p)));
            t.busy -= 1;
            todo.1.notify_all();
        }
    };
    let over = AtomicBool::new(false);
    std::thread::scope(|s| {
        let all: Vec<_> = (0..4).map(|_| s.spawn(work)).collect();
        let (over, files, size) = (&over, &files, &size);
        let tell = s.spawn(move || {
            while !over.load(Ordering::Relaxed) {
                progress(files.load(Ordering::Relaxed), size.load(Ordering::Relaxed));
                std::thread::park_timeout(Duration::from_millis(250));
            }
        });
        for h in all {
            let _ = h.join();
        }
        over.store(true, Ordering::Relaxed);
        tell.thread().unpark();
    });
    if stop.load(Ordering::Relaxed) {
        return None;
    }
    let mut nodes = nodes.into_inner();
    let mut kids = vec![vec![]; nodes.len()];
    // A folder is always listed after the one it is in, so one pass from the end adds everything up.
    for i in (1..nodes.len()).rev() {
        let (p, size, files) = (nodes[i].parent as usize, nodes[i].size, nodes[i].files);
        nodes[p].size += size;
        nodes[p].files += files;
        kids[p].push(i as u32);
    }
    for k in &mut kids {
        k.sort_by_key(|i| Reverse(nodes[*i as usize].size));
    }
    let mut big: Vec<Big> = big.into_inner().into_iter().map(|Reverse((size, modified, path))| Big { path, size, modified }).collect();
    big.sort_by_key(|b| Reverse(b.size));
    Some(Found { root: root.into(), nodes, kids, big, kinds: kinds.map(|k| k.into_inner()), closed: closed.into_inner() })
}

fn millis(t: Option<SystemTime>) -> i64 {
    t.and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as i64)
}

#[derive(Default)]
pub struct Storage {
    found: Mutex<Option<Arc<Found>>>,
    stop: Mutex<Arc<AtomicBool>>,
}
#[derive(Serialize, Clone)]
struct Progress {
    files: u64,
    size: u64,
    /// Seconds it took, once finished.
    done: Option<f64>,
    closed: u64,
}

/// Starts adding up a drive or folder. Progress arrives as `storage:scan`.
#[tauri::command(async)]
pub fn storage_scan(app: AppHandle, s: State<Storage>, root: String) -> Res<()> {
    let root = PathBuf::from(root);
    if !root.is_absolute() || !root.is_dir() {
        return Err("That folder does not exist.".into());
    }
    let stop = Arc::new(AtomicBool::new(false));
    std::mem::replace(&mut *s.stop.lock(), stop.clone()).store(true, Ordering::Relaxed);
    *s.found.lock() = None;
    std::thread::spawn(move || {
        let t = Instant::now();
        let tell = app.clone();
        let r = walk(&root, &stop, move |files, size| drop(tell.emit("storage:scan", Progress { files, size, done: None, closed: 0 })), false);
        // Stopped, or replaced by another.
        let Some(f) = r else { return };
        let p = Progress { files: f.nodes[0].files, size: f.nodes[0].size, done: Some(t.elapsed().as_secs_f64()), closed: f.closed };
        *app.state::<Storage>().found.lock() = Some(Arc::new(f));
        let _ = app.emit("storage:scan", p);
    });
    Ok(())
}

/// Stops, and frees what was found.
#[tauri::command]
pub fn storage_forget(s: State<Storage>) {
    s.stop.lock().store(true, Ordering::Relaxed);
    *s.found.lock() = None;
}

#[derive(Serialize)]
pub struct Child {
    id: u32,
    name: String,
    size: u64,
    files: u64,
    /// Whether it has folders of its own.
    more: bool,
}
#[derive(Serialize)]
pub struct Folder {
    id: u32,
    path: String,
    /// The way here: id and name from the top.
    trail: Vec<(u32, String)>,
    size: u64,
    files: u64,
    /// Files directly in this folder.
    loose: u64,
    children: Vec<Child>,
}

#[tauri::command(async)]
pub fn storage_folder(s: State<Storage>, id: u32) -> Res<Folder> {
    let f = s.found.lock().clone().ok_or("Look at a drive first.")?;
    folder(&f, id).ok_or("unknown folder".into())
}
fn folder(f: &Found, id: u32) -> Option<Folder> {
    let n = f.nodes.get(id as usize)?;
    let kids = &f.kids[id as usize];
    let mut trail = vec![];
    let mut i = id;
    while i != 0 {
        trail.push((i, f.nodes[i as usize].name.to_string()));
        i = f.nodes[i as usize].parent;
    }
    trail.push((0, f.root.to_string_lossy().into()));
    trail.reverse();
    let children = kids.iter().take(60).map(|k| {
        let c = &f.nodes[*k as usize];
        Child { id: *k, name: c.name.to_string(), size: c.size, files: c.files, more: !f.kids[*k as usize].is_empty() }
    });
    Some(Folder {
        id,
        path: f.path(id).to_string_lossy().into(),
        trail,
        size: n.size,
        files: n.files,
        loose: n.size - kids.iter().map(|k| f.nodes[*k as usize].size).sum::<u64>(),
        children: children.collect(),
    })
}

#[derive(Serialize)]
pub struct Overview {
    big: Vec<Big>,
    kinds: HashMap<&'static str, u64>,
}
/// The largest files and the total for each kind of file.
#[tauri::command(async)]
pub fn storage_overview(s: State<Storage>) -> Res<Overview> {
    let f = s.found.lock().clone().ok_or("Look at a drive first.")?;
    Ok(Overview { big: f.big.clone(), kinds: KINDS.into_iter().zip(f.kinds).collect() })
}

/// Shows something the scan found in File Explorer. AURA itself never deletes it.
#[tauri::command(async)]
pub fn storage_reveal(s: State<Storage>, path: Option<String>, id: Option<u32>) -> Res<()> {
    let f = s.found.lock().clone().ok_or("Look at a drive first.")?;
    let p = match (path, id) {
        (Some(p), _) if f.big.iter().any(|b| b.path == p) => PathBuf::from(p),
        (None, Some(i)) if (i as usize) < f.nodes.len() => f.path(i),
        _ => return Err("unknown file".into()),
    };
    if !p.exists() {
        return Err("That file has been moved or deleted.".into());
    }
    if crate::system::hands_off("reveal") { Ok(()) } else { crate::files::reveal(&p) }
}

/// Size of an installed program's folder.
pub fn size_of(path: &Path) -> Option<u64> {
    walk(path, &AtomicBool::new(false), |_, _| {}, true).map(|f| f.nodes[0].size)
}

// Cleaning up ------------------------------------------------------------------------------------------------

/// Files newer than this may still be needed by whatever made them.
const OLD: Duration = Duration::from_secs(7 * 24 * 3600);

struct Place {
    id: &'static str,
    dirs: Vec<PathBuf>,
}
fn places() -> Vec<Place> {
    if crate::system::hands_off("clean-up folders") {
        let t = std::env::var_os("AURA_TEMP_ROOT").map(PathBuf::from);
        return vec![Place { id: "temp", dirs: t.into_iter().collect() }];
    }
    let Some(local) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from) else { return vec![] };
    // Only if it really is a temporary folder: a variable pointing somewhere else must not empty it.
    let temp = Some(std::env::temp_dir()).filter(|t| t.components().count() > 2 && t.file_name().is_some_and(|n| ["temp", "tmp"].contains(&n.to_string_lossy().to_lowercase().as_str())));
    vec![
        Place { id: "temp", dirs: temp.into_iter().collect() },
        Place { id: "crash", dirs: vec![local.join("CrashDumps"), local.join(r"Microsoft\Windows\WER\ReportArchive"), local.join(r"Microsoft\Windows\WER\ReportQueue")] },
        Place { id: "shaders", dirs: vec![local.join("D3DSCache")] },
    ]
}

#[derive(Serialize, Default, Debug, PartialEq)]
pub struct Cleaned {
    size: u64,
    files: u64,
    /// In use or protected, so left alone.
    kept: u64,
}

/// Visits old files below `dir`, deleting them when `delete` is set. Returns whether the folder is now empty.
fn clean(dir: &Path, before: SystemTime, delete: bool, out: &mut Cleaned) -> bool {
    let Ok(list) = std::fs::read_dir(dir) else { return false };
    let mut empty = true;
    for e in list.flatten() {
        let (Ok(t), Ok(m)) = (e.file_type(), e.metadata()) else {
            empty = false;
            continue;
        };
        let old = |t: std::io::Result<SystemTime>| t.is_ok_and(|t| t < before);
        // A link is neither followed nor removed: what it points to is not temporary.
        if t.is_symlink() {
            empty = false;
        } else if t.is_dir() {
            let clear = clean(&e.path(), before, delete, out);
            // Deleting its files has just touched the folder, so go by when it was made.
            let gone = clear && delete && old(m.created()) && std::fs::remove_dir(e.path()).is_ok();
            empty &= gone;
        } else if old(m.modified()) && old(m.created()) {
            if delete && std::fs::remove_file(e.path()).is_err() {
                out.kept += 1;
                empty = false;
                continue;
            }
            out.files += 1;
            out.size += m.len();
            empty &= delete;
        } else {
            empty = false;
        }
    }
    empty
}

#[derive(Serialize)]
pub struct Leftover {
    id: &'static str,
    #[serde(flatten)]
    found: Cleaned,
}
#[derive(Serialize)]
pub struct Leftovers {
    places: Vec<Leftover>,
    bin: u64,
    bin_files: u64,
}

#[tauri::command(async)]
pub fn cleanup_look() -> Leftovers {
    let before = SystemTime::now() - OLD;
    let places = places().into_iter().map(|p| {
        let mut found = Cleaned::default();
        for d in &p.dirs {
            clean(d, before, false, &mut found);
        }
        Leftover { id: p.id, found }
    });
    let places = places.collect();
    let mut q = SHQUERYRBINFO { cbSize: size_of_val(&SHQUERYRBINFO::default()) as u32, ..Default::default() };
    let ok = unsafe { SHQueryRecycleBinW(None, &mut q) }.is_ok();
    let (bin, bin_files) = if ok { (q.i64Size.max(0) as u64, q.i64NumItems.max(0) as u64) } else { (0, 0) };
    Leftovers { places, bin, bin_files }
}

/// Deletes the old files in the chosen places. Anything in use stays.
#[tauri::command(async)]
pub fn cleanup_run(ids: Vec<String>) -> Res<Cleaned> {
    let before = SystemTime::now().checked_sub(OLD).ok_or_else(|| err("bad clock"))?;
    let mut out = Cleaned::default();
    for p in places().into_iter().filter(|p| ids.iter().any(|i| i == p.id)) {
        for d in &p.dirs {
            clean(d, before, true, &mut out);
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn place(name: &str) -> PathBuf {
        let p = std::env::current_dir().unwrap().join("target").join(format!("storage-{name}"));
        let _ = fs::remove_dir_all(&p);
        fs::create_dir_all(&p).unwrap();
        p
    }
    fn age(p: &Path, days: u64) {
        let t = SystemTime::now() - Duration::from_secs(days * 86400);
        use std::os::windows::fs::{FileTimesExt, OpenOptionsExt};
        let f = fs::OpenOptions::new().write(true).custom_flags(FILE_FLAG_BACKUP_SEMANTICS.0).open(p).unwrap();
        f.set_times(fs::FileTimes::new().set_modified(t).set_created(t)).unwrap();
    }

    #[test]
    fn folders_add_up() {
        let r = place("sum");
        fs::create_dir_all(r.join("a/b")).unwrap();
        fs::create_dir_all(r.join("c")).unwrap();
        fs::write(r.join("a/one.jpg"), vec![0; 3000]).unwrap();
        fs::write(r.join("a/b/two.mp4"), vec![0; 2_000_000]).unwrap();
        fs::write(r.join("top.txt"), vec![0; 50]).unwrap();
        let f = walk(&r, &AtomicBool::new(false), |_, _| {}, false).unwrap();
        let top = folder(&f, 0).unwrap();
        assert_eq!((top.size, top.files, top.loose), (2_003_050, 3, 50));
        assert_eq!(top.children.iter().map(|c| (c.name.as_str(), c.size)).collect::<Vec<_>>(), [("a", 2_003_000), ("c", 0)]);
        let a = folder(&f, top.children[0].id).unwrap();
        assert_eq!((a.loose, a.trail.len(), a.children[0].name.as_str()), (3000, 2, "b"));
        assert!(Path::new(&a.path) == r.join("a"));
        assert_eq!(f.big.len(), 1);
        assert_eq!((f.kinds[2], f.kinds[3], f.kinds[5]), (3000, 2_000_000, 50));
        assert!(walk(&r, &AtomicBool::new(true), |_, _| {}, false).is_none());
    }

    #[test]
    fn only_old_files_are_cleaned_and_links_are_left() {
        let (r, outside) = (place("clean"), place("precious"));
        fs::write(outside.join("photo.jpg"), "keep me").unwrap();
        age(&outside.join("photo.jpg"), 400);
        for (f, days) in [("old.tmp", 30), ("new.tmp", 1), ("sub/old.log", 30), ("busy/held.tmp", 30)] {
            let p = r.join(f);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(&p, "12345").unwrap();
            age(&p, days);
        }
        // Copied in today with an old date of its own: still in use as far as anyone knows.
        fs::write(r.join("copied.tmp"), "1").unwrap();
        fs::File::options().write(true).open(r.join("copied.tmp")).unwrap().set_modified(SystemTime::now() - OLD * 9).unwrap();
        age(&r.join("sub"), 30);
        let link = std::process::Command::new("cmd").args(["/c", "mklink", "/J"]).arg(r.join("link")).arg(&outside).output().unwrap();
        assert!(link.status.success());
        use std::os::windows::fs::OpenOptionsExt;
        let held = fs::OpenOptions::new().read(true).share_mode(0).open(r.join("busy/held.tmp")).unwrap();

        let before = SystemTime::now() - OLD;
        let mut seen = Cleaned::default();
        clean(&r, before, false, &mut seen);
        assert_eq!(seen, Cleaned { size: 15, files: 3, kept: 0 });
        assert!(r.join("old.tmp").exists());

        let mut done = Cleaned::default();
        clean(&r, before, true, &mut done);
        assert_eq!(done, Cleaned { size: 10, files: 2, kept: 1 });
        assert!(!r.join("old.tmp").exists() && !r.join("sub").exists());
        assert!(r.join("new.tmp").exists() && r.join("copied.tmp").exists() && r.join("busy/held.tmp").exists());
        assert!(outside.join("photo.jpg").exists());
        drop(held);
    }

    /// The real system drive. Prints totals only.
    #[test]
    #[ignore]
    fn measure() {
        let t = Instant::now();
        let f = walk(Path::new(r"C:\"), &AtomicBool::new(false), |_, _| {}, true).unwrap();
        println!("{} files, {} folders, {} GB, {} closed, {:?}", f.nodes[0].files, f.nodes.len(), f.nodes[0].size >> 30, f.closed, t.elapsed());
        for d in storage_drives() {
            println!("{} {} of {} GB free, {}", d.kind, d.free >> 30, d.total >> 30, d.system);
        }
        let l = cleanup_look();
        println!("{:?} bin {}", l.places.iter().map(|p| (p.id, p.found.size >> 20, p.found.files)).collect::<Vec<_>>(), l.bin >> 20);
    }
}
