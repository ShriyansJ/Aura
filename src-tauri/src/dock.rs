//! Pinned items, running applications, icons and launching.

use crate::homes::{self, Home};
use crate::monitors::{hash, unwide, wide};
use crate::shell::{bring_to_front, class_of, cloaked, top_windows};
use crate::store::{err, Res, Store};
use crate::wallpaper::Com;
use parking_lot::Mutex;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::Path;
use tauri::{AppHandle, Emitter, Manager, State};
use windows::core::{Interface, GUID, HSTRING, PCWSTR, PWSTR};
use windows::Management::Deployment::PackageManager;
use windows::Win32::Foundation::*;
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::Storage::EnhancedStorage::{PKEY_AppUserModel_ID, PKEY_AppUserModel_RelaunchCommand, PKEY_AppUserModel_RelaunchDisplayNameResource};
use windows::Win32::Storage::Packaging::Appx::GetApplicationUserModelId;
use windows::Win32::System::Com::*;
use windows::Win32::System::Threading::*;
use windows::Win32::UI::Shell::PropertiesSystem::*;
use windows::Win32::UI::Shell::*;
use windows::Win32::UI::WindowsAndMessaging::*;

#[derive(Serialize, Clone, PartialEq, Debug)]
pub struct Window {
    pub hwnd: isize,
    pub title: String,
}

#[derive(Serialize, Clone, PartialEq, Debug)]
pub struct Running {
    /// App user model id when the window has one, otherwise the executable path in lower case.
    pub key: String,
    pub name: String,
    pub exe: String,
    pub aumid: Option<String>,
    /// What starts it again, when that is not simply its file.
    pub home: Option<Home>,
    pub windows: Vec<Window>,
    pub active: bool,
}

static RUNNING: Mutex<Vec<Running>> = Mutex::new(vec![]);
/// Homes found since AURA started, by app id and file. Looking one up reads the Start menu.
static HOMES: Mutex<Option<HashMap<String, Option<Home>>>> = Mutex::new(None);

pub fn is_known_window(hwnd: HWND) -> bool {
    RUNNING.lock().iter().any(|r| r.windows.iter().any(|w| w.hwnd == hwnd.0 as isize))
}

unsafe fn prop_string(store: &IPropertyStore, key: &PROPERTYKEY) -> Option<String> {
    let v = store.GetValue(key).ok()?;
    let s = v.to_string();
    (!s.is_empty()).then_some(s)
}

pub unsafe fn exe_of(pid: u32) -> Option<String> {
    let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
    let mut buf = [0u16; 1024];
    let mut n = buf.len() as u32;
    let ok = QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut n).is_ok();
    let _ = CloseHandle(h);
    ok.then(|| String::from_utf16_lossy(&buf[..n as usize]))
}

/// The app id of a program from the Store, which its windows do not always carry.
unsafe fn store_id(pid: u32) -> Option<String> {
    let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
    let mut buf = [0u16; 256];
    let mut n = buf.len() as u32;
    let r = GetApplicationUserModelId(h, &mut n, Some(PWSTR(buf.as_mut_ptr())));
    let _ = CloseHandle(h);
    (r == ERROR_SUCCESS).then(|| unwide(&buf))
}

/// The package family a file in the protected WindowsApps folder belongs to. Folders there are named
/// `Name_Version_Architecture_Resource_Publisher`, and the version changes with every update.
fn family_of(path: &str) -> Option<String> {
    let at = path.to_lowercase().find(r"\windowsapps\")? + r"\windowsapps\".len();
    let parts: Vec<_> = path.get(at..)?.split('\\').next()?.split('_').collect();
    (parts.len() == 5).then(|| format!("{}_{}", parts[0], parts[4]))
}

/// Windows refuses to start Store apps by their file, so this finds the entry in the app list that does start them.
fn store_app(path: &str) -> Option<String> {
    let family = family_of(path)?;
    let file = Path::new(path).file_name()?.to_str()?.to_lowercase();
    let mut first = None;
    for p in PackageManager::new().ok()?.FindPackagesByUserSecurityIdPackageFamilyName(&HSTRING::new(), &HSTRING::from(&family)).ok()? {
        let ids: Vec<String> = p.GetAppListEntries().ok()?.into_iter().filter_map(|e| Some(e.AppUserModelId().ok()?.to_string())).collect();
        // A package can hold several apps. Its manifest says which program each one runs.
        let manifest = p.InstalledPath().ok().and_then(|d| std::fs::read_to_string(Path::new(&d.to_string()).join("AppxManifest.xml")).ok()).unwrap_or_default().to_lowercase();
        let runs = |id: &String| {
            let app = format!("id=\"{}\"", id.rsplit('!').next().unwrap_or_default().to_lowercase());
            manifest.split("<application ").skip(1).filter_map(|t| t.split('>').next()).any(|t| t.contains(&app) && (t.contains(&format!("\\{file}\"")) || t.contains(&format!("\"{file}\""))))
        };
        if let Some(id) = ids.iter().find(|i| runs(i)) {
            return Some(format!(r"shell:AppsFolder\{id}"));
        }
        first = first.or(ids.into_iter().next());
    }
    first.map(|id| format!(r"shell:AppsFolder\{id}"))
}

/// The product name from version info would need another API; the file name reads well enough as a fallback.
pub fn stem(path: &str) -> String {
    let s = Path::new(path).file_stem().and_then(|s| s.to_str()).unwrap_or(path);
    let mut c = s.chars();
    c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default()
}

fn list_running() -> Vec<Running> {
    let mut out: Vec<Running> = vec![];
    let me = std::process::id();
    unsafe {
        let fg = GetForegroundWindow();
        for h in top_windows() {
            if !IsWindowVisible(h).as_bool() || cloaked(h) {
                continue;
            }
            let ex = GetWindowLongPtrW(h, GWL_EXSTYLE) as u32;
            let owned = GetWindow(h, GW_OWNER).is_ok_and(|o| !o.is_invalid());
            if ex & (WS_EX_TOOLWINDOW.0 | WS_EX_NOACTIVATE.0) != 0 || (owned && ex & WS_EX_APPWINDOW.0 == 0) {
                continue;
            }
            let mut t = [0u16; 256];
            if GetWindowTextW(h, &mut t) == 0 || class_of(h) == "Progman" {
                continue;
            }
            let mut pid = 0;
            GetWindowThreadProcessId(h, Some(&mut pid));
            if pid == me {
                continue;
            }
            let Some(exe) = exe_of(pid) else { continue };
            let props = SHGetPropertyStoreForWindow::<IPropertyStore>(h).ok();
            let prop = |k| props.as_ref().and_then(|s| prop_string(s, k));
            let aumid = prop(&PKEY_AppUserModel_ID).or_else(|| family_of(&exe).and_then(|_| store_id(pid)));
            let mut key = aumid.clone().unwrap_or_else(|| exe.to_lowercase());
            // Apps from the Store start by their id.
            let home = if aumid.as_deref().is_some_and(|a| a.contains('!')) {
                None
            } else {
                let slot = format!("{key}|{}", exe.to_lowercase());
                let known = HOMES.lock().get_or_insert_default().get(&slot).cloned();
                known.unwrap_or_else(|| {
                    let says = prop(&PKEY_AppUserModel_RelaunchCommand).map(|c| (c, prop(&PKEY_AppUserModel_RelaunchDisplayNameResource).unwrap_or_default()));
                    let found = homes::find(&exe, aumid.as_deref(), says.as_ref().map(|(c, n)| (c.as_str(), n.as_str())));
                    HOMES.lock().get_or_insert_default().insert(slot, found.clone());
                    found
                })
            };
            // A game and the window that starts it are two programs, but one thing on the dock.
            if let Some(h) = home.as_ref().filter(|h| homes::launcher(&h.target)) {
                key = h.target.clone();
            }
            let window = Window { hwnd: h.0 as isize, title: unwide(&t) };
            let active = h == fg;
            match out.iter_mut().find(|r| r.key == key) {
                Some(r) => {
                    r.windows.push(window);
                    r.active |= active;
                }
                None => {
                    // Store apps all run inside one host executable, so its name would be useless.
                    let hosted = exe.to_lowercase().ends_with("applicationframehost.exe");
                    let name = if hosted { window.title.clone() } else { home.as_ref().map_or_else(|| stem(&exe), |h| h.title.clone()) };
                    out.push(Running { key, name, exe, aumid, home, windows: vec![window], active })
                }
            }
        }
    }
    // Window order changes with focus; a stable order stops dock icons jumping around.
    out.sort_by(|a, b| a.key.cmp(&b.key));
    for r in &mut out {
        r.windows.sort_by_key(|w| w.hwnd);
    }
    out
}

pub fn scan(app: &AppHandle) {
    let next = list_running();
    let mut cur = RUNNING.lock();
    if *cur != next {
        *cur = next.clone();
        drop(cur);
        crate::games::watch(app, &next);
        let _ = app.emit("dock:running", next);
    }
}

#[tauri::command]
pub fn dock_running() -> Vec<Running> {
    RUNNING.lock().clone()
}

#[derive(Default)]
pub struct Identity {
    pub exe: Option<String>,
    pub args: String,
    pub aumid: Option<String>,
}

/// Resolves what a pinned item runs, so its running windows can be matched to it.
pub fn identify(target: &str) -> Identity {
    let _com = Com::new();
    unsafe {
        if target.to_lowercase().ends_with(".lnk") {
            let r = (|| -> windows::core::Result<_> {
                let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
                let p = wide(target);
                link.cast::<IPersistFile>()?.Load(PCWSTR(p.as_ptr()), STGM_READ)?;
                let mut b = [0u16; 1024];
                let _ = link.GetPath(&mut b, std::ptr::null_mut(), 0);
                let exe = Some(unwide(&b)).filter(|s| !s.is_empty());
                let mut a = [0u16; 2048];
                let _ = link.GetArguments(&mut a);
                let aumid = prop_string(&link.cast::<IPropertyStore>()?, &PKEY_AppUserModel_ID);
                Ok(Identity { exe, args: unwide(&a).trim().into(), aumid })
            })();
            return r.unwrap_or_default();
        }
        if let Some(id) = target.strip_prefix(r"shell:AppsFolder\") {
            // System.Link.TargetParsingPath
            let key = PROPERTYKEY { fmtid: GUID::from_u128(0xb9b4b3fc_2b51_4a42_b5d8_324146afcf25), pid: 2 };
            let p = wide(target);
            let exe = SHCreateItemFromParsingName::<_, _, IShellItem2>(PCWSTR(p.as_ptr()), None)
                .and_then(|i| i.GetString(&key))
                .ok()
                .and_then(|s| {
                    let r = s.to_string().ok();
                    CoTaskMemFree(Some(s.0 as *const _));
                    r
                });
            return Identity { exe: exe.filter(|s| !s.is_empty()), aumid: Some(id.into()), ..Default::default() };
        }
    }
    Identity { exe: target.to_lowercase().ends_with(".exe").then(|| target.to_string()), ..Default::default() }
}

pub fn item(kind: &str, title: &str, target: &str) -> Value {
    let i = if matches!(kind, "app" | "path") { identify(target) } else { Identity::default() };
    json!({ "id": hash(target), "kind": kind, "title": title, "target": target, "exe": i.exe, "aumid": i.aumid })
}

/// A launcher's address has no icon of its own, so the pin remembers where to take one from.
fn home_item(h: &Home, title: &str) -> Value {
    let mut i = item("path", title, &h.target);
    if homes::launcher(&h.target) {
        i["icon"] = json!(h.icon);
    }
    if i["exe"].is_null() {
        i["exe"] = json!(h.exe);
    }
    i
}

fn tool(id: &str) -> Option<Value> {
    crate::tools::TOOLS.iter().find(|t| t.id == id).map(|t| item("aura", t.title, t.id))
}

/// First-run dock: whatever the user already pinned to the Windows taskbar.
pub fn seed(store: &Store) -> Res<()> {
    if store.get("/dock/items").is_array() {
        return Ok(());
    }
    // AURA's own on the left, then the user's programs, then the Recycle Bin.
    let mut items = vec![item("aura", "AURA", "settings")];
    for id in ["search", "boards", "canvas"] {
        items.extend(tool(id));
    }
    items.push(json!({"id": "sep", "kind": "separator", "title": "", "target": ""}));
    let first = items.len();
    if let Ok(a) = std::env::var("APPDATA") {
        let dir = Path::new(&a).join(r"Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar");
        let mut links: Vec<_> = std::fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.path()).collect();
        links.sort();
        for p in links.iter().filter(|p| p.extension().is_some_and(|e| e == "lnk")) {
            items.push(item("app", &stem(&p.to_string_lossy()), &p.to_string_lossy()));
        }
    }
    if !items.iter().any(|i| i["title"] == "File Explorer") {
        items.insert(first, item("app", "File Explorer", r"shell:AppsFolder\Microsoft.Windows.Explorer"));
    }
    items.push(json!({"id": "sep2", "kind": "separator", "title": "", "target": ""}));
    items.push(item("shell", "Recycle Bin", "shell:RecycleBinFolder"));
    store.patch(&json!({"dock": {"items": items}})).map(|_| ())
}

/// A better pin for one made to a program's own file, or to a shortcut whose program has moved.
fn better(i: &Value) -> Option<Value> {
    let (target, title) = (i["target"].as_str()?, i["title"].as_str().unwrap_or_default());
    let low = target.to_lowercase();
    if low.ends_with(".lnk") && matches!(i["kind"].as_str(), Some("app" | "path")) && i["exe"].as_str().is_some_and(|e| !Path::new(e).exists()) && Path::new(target).exists() {
        let now = identify(target);
        let mut n = i.clone();
        n["exe"] = json!(now.exe?);
        return Some(n);
    }
    let h = (i["kind"] == "path" && low.ends_with(".exe")).then(|| homes::of_file(target)).flatten()?;
    // A name someone gave it stays.
    Some(home_item(&h, if title.is_empty() || title == stem(target) { &h.title } else { title }))
}

/// Pins to the file of a Store app, made before this was understood, become pins to the app. So do pins to files that
/// do not start by themselves, or that move with every update.
pub fn mend(store: &Store) -> Res<()> {
    let old = store.get("/dock/items").as_array().cloned().unwrap_or_default();
    let mut items: Vec<Value> = vec![];
    for i in &old {
        let app = (i["kind"] == "path").then(|| i["target"].as_str().and_then(store_app)).flatten();
        let new = app.map(|t| item("app", i["title"].as_str().unwrap_or_default(), &t)).or_else(|| better(i)).unwrap_or_else(|| i.clone());
        if !items.iter().any(|x| x["id"] == new["id"]) {
            items.push(new);
        }
    }
    if items != old {
        store.patch(&json!({"dock": {"items": items}}))?;
    }
    Ok(())
}

fn open(target: &str) -> Res<()> {
    // The app list names Steam's and Epic's games by address, which opens on its own but not as an app.
    let target = target.strip_prefix(r"shell:AppsFolder\").filter(|t| t.contains("://")).unwrap_or(target);
    let app = store_app(target);
    let t = wide(app.as_deref().unwrap_or(target));
    let op = wide("open");
    let r = unsafe {
        ShellExecuteW(None, PCWSTR(op.as_ptr()), PCWSTR(t.as_ptr()), PCWSTR::null(), PCWSTR::null(), SW_SHOWNORMAL)
    };
    if r.0 as usize > 32 {
        Ok(())
    } else {
        Err("Windows could not open that item. It may have been moved or uninstalled.".into())
    }
}

/// Opens an installed app by its Windows app id.
pub fn open_app(aumid: &str) -> Res<()> {
    open_uri(&format!(r"shell:AppsFolder\{aumid}"))
}

pub fn open_uri(uri: &str) -> Res<()> {
    let _com = Com::new();
    open(uri)
}

/// Launches by id, so a page can only start something the user pinned.
#[tauri::command(async)]
pub fn dock_launch(app: AppHandle, store: State<Store>, id: String) -> Res<()> {
    let items = store.get("/dock/items");
    let it = items.as_array().and_then(|a| a.iter().find(|i| i["id"] == id.as_str())).ok_or("not pinned")?;
    let target = it["target"].as_str().ok_or("no target")?;
    if it["kind"] == "aura" {
        return if target == "settings" { crate::open_settings(&app, None) } else { crate::tools::open(&app, target, None) };
    }
    if !target.to_lowercase().ends_with(".exe") && crate::system::hands_off(&format!("launch {} {target}", it["kind"].as_str().unwrap_or_default())) {
        return Ok(());
    }
    let _com = Com::new();
    // Uninstalling and tidying up can take the shortcut and leave the program.
    match it["exe"].as_str() {
        Some(e) if target.to_lowercase().ends_with(".lnk") && !Path::new(target).exists() && Path::new(e).is_file() => open(e),
        _ => open(target),
    }
}

/// Opens something from the Start menu, checked against what Windows lists there.
#[tauri::command(async)]
pub fn app_open(target: String) -> Res<()> {
    if !apps_list()?.iter().any(|a| a.target == target) {
        return Err("That app is no longer installed.".into());
    }
    if crate::system::hands_off(&format!("open {target}")) { Ok(()) } else { open_uri(&target) }
}

/// Opens another copy of something that is running but not pinned.
#[tauri::command(async)]
pub fn dock_launch_running(key: String) -> Res<()> {
    let r = RUNNING.lock().iter().find(|r| r.key == key).cloned().ok_or("not running")?;
    if let Some(h) = &r.home {
        return if crate::system::hands_off(&format!("launch {}", h.target)) { Ok(()) } else { open_uri(&h.target) };
    }
    let _com = Com::new();
    match r.aumid {
        Some(id) => open(&format!(r"shell:AppsFolder\{id}")).or_else(|_| open(&r.exe)),
        None => open(&r.exe),
    }
}

/// Focus a window, or minimise it when it is already in front, like the Windows taskbar.
#[tauri::command(async)]
pub fn window_activate(hwnd: isize) -> Res<()> {
    let h = HWND(hwnd as *mut _);
    if !is_known_window(h) {
        return Err("That window has closed.".into());
    }
    unsafe {
        if GetForegroundWindow() == h && !IsIconic(h).as_bool() {
            let _ = ShowWindowAsync(h, SW_MINIMIZE);
        } else {
            bring_to_front(h);
        }
    }
    Ok(())
}

/// Asks a window to close, so programs can still prompt to save.
#[tauri::command(async)]
pub fn window_close(hwnd: isize) -> Res<()> {
    let h = HWND(hwnd as *mut _);
    if !is_known_window(h) {
        return Err("That window has closed.".into());
    }
    unsafe { PostMessageW(Some(h), WM_CLOSE, WPARAM(0), LPARAM(0)).map_err(err) }
}

/// Brings a window of a running program forward.
pub fn window_front(hwnd: isize) -> Res<()> {
    let h = HWND(hwnd as *mut _);
    if !is_known_window(h) {
        return Err("That window has closed.".into());
    }
    bring_to_front(h);
    Ok(())
}

/// The pin for a file, folder, shortcut or installed app: what starts it, its name, and how to know it when it runs.
pub fn pin_for(target: &str, title: &str) -> Value {
    let (target, title) = (target.to_string(), title.to_string());
    // What is running has been looked up already, with what its window says about itself.
    let running = RUNNING.lock().iter().find(|r| r.exe == target && r.name == title).and_then(|r| r.home.clone());
    let listed = target.strip_prefix(r"shell:AppsFolder\").filter(|t| homes::launcher(t)).map(String::from);
    let address = listed.or_else(|| homes::of_url_file(&target)).map(|u| Home { target: u, title: stem(&target), exe: None, icon: target.clone() });
    let home = running.or(address).or_else(|| (target.to_lowercase().ends_with(".exe") && Path::new(&target).exists()).then(|| homes::of_file(&target)).flatten());
    let title = match &home {
        Some(h) if title.is_empty() => h.title.clone(),
        _ if title.is_empty() => stem(&target),
        _ => title,
    };
    let target = store_app(&target).unwrap_or(target);
    let is_app = target.starts_with(r"shell:AppsFolder\");
    home.map_or_else(|| item(if is_app { "app" } else { "path" }, &title, &target), |h| home_item(&h, &title))
}

/// Pins a file, folder, shortcut or installed app.
#[tauri::command(async)]
pub fn dock_pin(app: AppHandle, store: State<Store>, target: String, title: String) -> Res<()> {
    let own = tool(&target);
    if own.is_none() && !target.starts_with(r"shell:AppsFolder\") && !Path::new(&target).exists() {
        return Err("That file does not exist.".into());
    }
    let new = own.unwrap_or_else(|| pin_for(&target, &title));
    let mut items = store.get("/dock/items").as_array().cloned().unwrap_or_default();
    if items.iter().any(|i| i["id"] == new["id"]) {
        return Ok(());
    }
    // Keep system items after the separator.
    let at = items.iter().position(|i| i["kind"] == "separator").unwrap_or(items.len());
    items.insert(at, new);
    let before = store.settings();
    let after = store.patch(&json!({"dock": {"items": items}}))?;
    crate::settings_changed(&app, &before, &after)
}

#[derive(Serialize)]
pub struct InstalledApp {
    pub title: String,
    pub target: String,
}

/// Everything in the Windows "All apps" list.
#[tauri::command(async)]
pub fn apps_list() -> Res<Vec<InstalledApp>> {
    let _com = Com::new();
    let mut out = vec![];
    unsafe {
        let name = |i: &IShellItem, k| {
            i.GetDisplayName(k).ok().and_then(|p| {
                let s = p.to_string().ok();
                CoTaskMemFree(Some(p.0 as *const _));
                s
            })
        };
        let root = wide("shell:AppsFolder");
        let folder: IShellItem = SHCreateItemFromParsingName(PCWSTR(root.as_ptr()), None).map_err(err)?;
        let items: IEnumShellItems = folder.BindToHandler(None, &BHID_EnumItems).map_err(err)?;
        loop {
            let mut slot = [None];
            let mut n = 0;
            if items.Next(&mut slot, Some(&mut n)).is_err() || n == 0 {
                break;
            }
            if let Some(i) = &slot[0] {
                if let (Some(title), Some(id)) = (name(i, SIGDN_NORMALDISPLAY), name(i, SIGDN_PARENTRELATIVEPARSING)) {
                    out.push(InstalledApp { title, target: format!(r"shell:AppsFolder\{id}") });
                }
            }
        }
    }
    out.sort_by_key(|a| a.title.to_lowercase());
    Ok(out)
}

/// Extracts an item's icon to a PNG and returns its path. Cached by target and modification time.
#[tauri::command(async)]
pub fn icon_for(app: AppHandle, target: String) -> Res<String> {
    let dir = app.path().app_local_data_dir().map_err(err)?.join("icons");
    std::fs::create_dir_all(&dir).map_err(err)?;
    let stamp = std::fs::metadata(&target).and_then(|m| m.modified()).ok();
    let out = dir.join(format!("{}.png", hash(&format!("{target}{stamp:?}"))));
    if !out.exists() {
        let _com = Com::new();
        // A protocol such as ms-settings: has no shell item, so use the app that owns it.
        let name = match target.as_str() {
            "ms-settings:" => r"shell:AppsFolder\windows.immersivecontrolpanel_cw5n1h2txyewy!microsoft.windows.immersivecontrolpanel",
            t => t,
        };
        unsafe { extract_icon(name, 128, SIIGBF_ICONONLY | SIIGBF_BIGGERSIZEOK) }?.save(&out).map_err(err)?;
    }
    Ok(out.to_string_lossy().into())
}

/// E_PENDING, which the bindings leave out.
const PENDING: windows::core::HRESULT = windows::core::HRESULT(0x8000000Au32 as i32);

pub unsafe fn extract_icon(target: &str, size: i32, how: SIIGBF) -> Res<image::RgbaImage> {
    let t = wide(target);
    let f: IShellItemImageFactory = SHCreateItemFromParsingName(PCWSTR(t.as_ptr()), None).map_err(err)?;
    // Windows prepares icons in the background and says "pending" until one is ready, mostly just after starting.
    let mut tries = 0;
    let bmp = loop {
        match f.GetImage(SIZE { cx: size, cy: size }, how) {
            Err(e) if e.code() == PENDING && tries < 50 => {
                tries += 1;
                std::thread::sleep(std::time::Duration::from_millis(40));
            }
            r => break r.map_err(err)?,
        }
    };
    let mut info = BITMAP::default();
    GetObjectW(bmp.into(), size_of::<BITMAP>() as i32, Some(&mut info as *mut _ as *mut _));
    let (w, h) = (info.bmWidth, info.bmHeight.abs());
    let mut bi = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: w,
            biHeight: -h,
            biPlanes: 1,
            biBitCount: 32,
            ..Default::default()
        },
        ..Default::default()
    };
    let mut px = vec![0u8; (w * h * 4) as usize];
    let dc = CreateCompatibleDC(None);
    let lines = GetDIBits(dc, bmp, 0, h as u32, Some(px.as_mut_ptr() as *mut _), &mut bi, DIB_RGB_COLORS);
    let _ = DeleteDC(dc);
    let _ = DeleteObject(bmp.into());
    if lines == 0 {
        return Err("could not read the icon".into());
    }
    // Shell bitmaps are premultiplied BGRA. Old icons have no alpha at all.
    let opaque = px.chunks_exact(4).all(|p| p[3] == 0);
    for p in px.chunks_exact_mut(4) {
        p.swap(0, 2);
        if opaque {
            p[3] = 255;
        } else if p[3] > 0 {
            let a = p[3] as u32;
            for c in &mut p[..3] {
                *c = (*c as u32 * 255 / a).min(255) as u8;
            }
        }
    }
    image::RgbaImage::from_raw(w as u32, h as u32, px).ok_or("bad icon size".into())
}


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn store_folders_give_their_family() {
        let f = r"C:\Program Files\WindowsApps\SpotifyAB.SpotifyMusic_1.314.3042.0_x64__zpdnekdrzrea0\Spotify.exe";
        assert_eq!(family_of(f).as_deref(), Some("SpotifyAB.SpotifyMusic_zpdnekdrzrea0"));
        // Start-by-name files live in a folder of the same name, and do start.
        assert_eq!(family_of(r"C:\Users\x\AppData\Local\Microsoft\WindowsApps\Spotify.exe"), None);
        assert_eq!(family_of(r"C:\Program Files\Mozilla Firefox\firefox.exe"), None);
    }

    #[test]
    fn pins_to_missing_store_apps_are_left_alone() {
        let s = Store::open(Path::new(":memory:")).unwrap();
        let gone = json!({"id": "a", "kind": "path", "title": "Gone", "target": r"C:\Program Files\WindowsApps\Aura.Nothing_1.0.0.0_x64__0000000000000\a.exe"});
        let plain = json!({"id": "b", "kind": "path", "title": "Notes", "target": r"C:\notes.txt"});
        s.patch(&json!({"dock": {"items": [gone, plain]}})).unwrap();
        mend(&s).unwrap();
        assert_eq!(s.get("/dock/items"), json!([gone, plain]));
    }

    #[test]
    fn pins_to_a_games_own_file_become_pins_to_the_game() {
        let d = std::env::temp_dir().join(format!("aura-mend-{}", std::process::id()));
        let game = d.join(r"steamapps\common\my_game");
        std::fs::create_dir_all(&game).unwrap();
        std::fs::write(d.join(r"steamapps\appmanifest_77.acf"), "\"name\"\t\"My Game\"\n\"installdir\"\t\"my_game\"").unwrap();
        let exe = game.join("run64.exe").to_string_lossy().to_string();
        let s = Store::open(Path::new(":memory:")).unwrap();
        let pins = |title: &str| json!([{"id": "a", "kind": "separator", "title": "", "target": ""}, {"id": "b", "kind": "path", "title": title, "target": exe, "exe": exe, "aumid": null}]);
        for (was, now) in [("Run64", "My Game"), ("Mine", "Mine")] {
            s.patch(&json!({"dock": {"items": pins(was)}})).unwrap();
            mend(&s).unwrap();
            let i = s.get("/dock/items");
            assert_eq!((i[0]["id"].as_str(), i[1]["target"].as_str(), i[1]["title"].as_str(), i[1]["icon"].as_str()), (Some("a"), Some("steam://rungameid/77"), Some(now), Some(exe.as_str())));
            // Once is enough.
            mend(&s).unwrap();
            assert_eq!(s.get("/dock/items"), i);
        }
        std::fs::remove_dir_all(d).unwrap();
    }

    /// Prints what the open windows would be pinned as, and what hidden ones say about themselves. Changes nothing.
    #[test]
    #[ignore]
    fn windows_on_this_pc() {
        let _com = Com::new();
        for r in list_running() {
            println!("{} [{}] {}\n   {:?}", r.name, r.key, r.exe, r.home.map(|h| h.target));
        }
        for h in top_windows() {
            let Some((c, n)) = (unsafe { SHGetPropertyStoreForWindow::<IPropertyStore>(h) }).ok().and_then(|s| unsafe { Some((prop_string(&s, &PKEY_AppUserModel_RelaunchCommand)?, prop_string(&s, &PKEY_AppUserModel_RelaunchDisplayNameResource)?)) }) else { continue };
            println!("says: {n} = {c}\n   {:?}", homes::find(r"C:\none\other.exe", None, Some((&c, &n))).map(|h| (h.title, h.target)));
        }
    }

    /// Needs Spotify from the Store. Changes nothing and starts nothing.
    #[test]
    #[ignore]
    fn spotify_is_found_even_from_an_old_version() {
        let _com = Com::new();
        let old = r"C:\Program Files\WindowsApps\SpotifyAB.SpotifyMusic_1.0.0.0_x64__zpdnekdrzrea0\Spotify.exe";
        assert_eq!(store_app(old).as_deref(), Some(r"shell:AppsFolder\SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify"));
        let s = Store::open(Path::new(":memory:")).unwrap();
        s.patch(&json!({"dock": {"items": [{"id": "a", "kind": "path", "title": "Spotify", "target": old}]}})).unwrap();
        mend(&s).unwrap();
        let i = s.get("/dock/items")[0].clone();
        assert_eq!((i["kind"].as_str(), i["title"].as_str()), (Some("app"), Some("Spotify")));
        assert_eq!(i["aumid"], "SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify");
    }
}
