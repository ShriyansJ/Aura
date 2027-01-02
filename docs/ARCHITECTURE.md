# AURA architecture

Status of each feature lives in [CHECKLIST.md](CHECKLIST.md). This file covers how the system is put together and why.

## 1. Design system

What the four references share, and the rule taken from each:

| Observation | Rule |
|---|---|
| The wallpaper is the hero. Panels are tinted from it, never neutral grey. | Each theme defines its glass tint from its wallpaper's shadow colour. Some materials pull that toward a colour of their own (`hue` in `theme.ts`). AURA's windows stay dark whatever the material. |
| Panels hug the left and right edges and leave the middle open. | Default layouts use two edge columns. The centre belongs to the scene, companion and dock. |
| One accent per scene, used only for state (progress, active, filled). | Each theme has `accent` plus a quieter `accent2`. Nothing else is saturated. |
| Type is geometric, light at large sizes and regular at small ones. | Lexend for UI and a dot-matrix clock in every look. Other faces can be chosen. |
| Hairline borders brighter at the top, with soft shadows. | The border is a 1px gradient, strength set by the material. |
| Small pixel companion sitting *in* the scene. | Sprites are nearest-neighbour scaled and rest on the dock or screen floor. |

Spacing is a 4px scale. Radius is a theme token. Motion is 180ms for state changes and 320-420ms with a soft overshoot for
shape changes. `prefers-reduced-motion` and the in-app switch both turn off travel and keep opacity.

## 2. Process and window model

A video wallpaper is played by a small process of its own (`aura.exe --video-wallpaper`), one per display. Its window is a child of
`Progman` between the icons (`SHELLDLL_DefView`) and Explorer's wallpaper (`WorkerW`), or of `WorkerW` on older layouts, and is never shown
if it cannot be placed there. It takes `pause` and `play` on its standard input and ends when that closes, so it cannot outlive AURA.

Changes that must not outlive AURA (the hidden taskbar, the coloured pointer) each have a second small process that waits for
AURA to end and undoes them if it did not. The pointer is only set for the Windows session, so nothing saved is changed.

One Rust process owns all state. Each desktop element is a **surface**: its own borderless transparent WebView2 window.

| Surface | Per monitor | Z-level | Input |
|---|---|---|---|
| `desktop` (widgets) | yes | Pinned to the bottom, owned by `Progman`, above icons | Window region = widget rectangles only |
| `fx` (petals, rain, snow) | if enabled | Pinned to the bottom | Fully click-through |
| `dock` | selected monitors | Topmost or desktop level | Region = visible dock; never activates |
| `notch` | selected monitors | Topmost | Region = visible notch; never activates |
| `companion` | selected monitors | Topmost or desktop level | Region = sprite and bubble; never activates |
| `toasts` | selected monitors | Topmost | Region = the cards; only exists while notifications or track cards are on, or a reminder is due |
| `settings` | single | Normal window | Normal. Destroyed on close to release memory |
| `app-<tool>` | single each | Normal window | The eleven tools. Each loads only its own code and is destroyed on close |

### Click-through by window region, not cursor polling

The common approach polls the cursor ~60 times a second and toggles `WS_EX_TRANSPARENT`. AURA instead has each surface report the
rectangles it occupies, and Rust applies them with `SetWindowRgn`. Windows then does the hit-testing: clicks outside a
widget land on the real desktop, including icons and the desktop context menu. Cost when idle is zero.

### Glass

CSS `backdrop-filter` cannot see outside its own window, and DWM acrylic has no adjustable radius. AURA composes the
wallpaper itself at the monitor's exact pixel size, sets it as the real Windows wallpaper, and draws the same image, offset and filtered, behind
each panel. That makes blur, saturation, brightness and opacity all genuinely adjustable. Trade-off: panels floating over
another app show frosted *wallpaper* (as Windows 11 Mica does), not that app's pixels.

### State flow

```
surface --invoke--> Rust module --> SQLite
                         |
                         +--emit--> every surface (settings:changed, media:changed, ...)
```

Defaults live once in `shared/defaults.json`. TypeScript infers its types from it and Rust embeds it. The database stores only
what differs from the defaults, so new settings appear without migrations.

## 3. Modules

| # | Module | Rust | Frontend | Phase |
|---|---|---|---|---|
| 1 | Desktop engine | `surfaces.rs`, `monitors.rs`, `shell.rs` | `surfaces/` | 1 |
| 2 | Theme engine | settings | `theme/` | 1 |
| 3 | Wallpaper manager | `wallpaper.rs` | `settings/gallery.tsx` | 1 |
| 3b | Video wallpapers | `video_wallpaper.rs` | `settings/gallery.tsx` | 6 |
| 3c | Updates | `updates.rs` | `settings/updates.tsx` | 6 |
| 3d | The picture and colours behind the glass while another program draws the desktop | `backdrop.rs` | `theme/theme.ts`, `theme/useLook.ts` | 6 |
| 4 | Widget manager | `store.rs` | `widgets/` | 2 |
| 5 | Notch engine | `surfaces.rs` | `surfaces/Notch` | 2 |
| 6 | Dock engine | `dock.rs`, `homes.rs`, `stack.rs` | `surfaces/Dock`, `surfaces/Stack`, `surfaces/Month`, `surfaces/Hub`, all three in `surfaces/Pop` | 2 |
| 7 | Companion engine | `companion.rs` | `surfaces/Companion` | 2 |
| 7a | Feeding and gravity | `companion.rs` | `surfaces/Meal`, `lib/route.ts` | 7 |
| 7b | Time together and unlocks | `bond.rs` | `lib/bond.ts`, `settings/cat.tsx` | 7 |
| 8 | Music | `media.rs`, `audio.rs`, `lyrics.rs` | widgets and notch | 2 (Windows media), 3 (volume, lyrics) |
| 8b | Spotify account | `spotify.rs` | `settings/spotify.tsx`, widget | 6 |
| 9 | Discord | `discord.rs` | widget and notch | 3 |
| 10 | Messaging | via 11 | widget, toast surface, notch | 3 |
| 11 | Notifications | `notifications.rs` | `surfaces/Toasts`, widget, notch | 3 |
| 12 | Productivity | `focus.rs`, `files.rs`, `clipboard.rs`, `pictures.rs`, `vision.rs`, `reminders.rs`, `tools.rs` | `apps/` | 2 (focus), 4 |
| 13 | Windows utilities | `system.rs`, `mixer.rs`, `quick.rs`, `power.rs`, `storage.rs`, `programs.rs`, `leftovers.rs`, `record.rs`, `blocker.rs`, `shelf.rs` | `apps/` | 5 |
| 13b | Games | `games.rs`, `homes.rs` | `ui/games.tsx`, `widgets/games.tsx`, `settings/games.tsx`, notch tab | 7 |
| 14 | Settings manager | `store.rs` | `settings/` | 1 |
| 14b | Search box | `dock.rs`, `files.rs` | `settings/find.tsx`, `settings/index.ts` | 7 |
| 14c | Backups | `backup.rs` | `settings/backups.tsx` | 7 |
| 14d | Speed check | `speed.rs` | `settings/speed.tsx` | 7 |

## 4. Windows APIs

| Need | API |
|---|---|
| Stable monitor identity, hot-plug | `EnumDisplayMonitors`, `EnumDisplayDevices` interface path, `WM_DISPLAYCHANGE` |
| Scaling | Per-monitor-v2 DPI, `GetDpiForMonitor` |
| Overlay input | `SetWindowRgn`, `WS_EX_NOACTIVATE`, `WS_EX_TRANSPARENT` |
| Pin to desktop | `WM_WINDOWPOSCHANGING` subclass, `GWLP_HWNDPARENT` = `Progman` |
| Explorer restart | `TaskbarCreated` message |
| Wallpaper per monitor | `IDesktopWallpaper` |
| Video wallpaper | `IMFMediaEngine` with the graphics card's decoder, drawn on a flip-model swap chain |
| Updates | Tauri's updater. Installers are signed with AURA's own key, and the signature names its version |
| Foreground, fullscreen, app list changes | `SetWinEventHook` (out of context, event-driven) |
| App icons, app list | `IShellItemImageFactory`, `shell:AppsFolder` |
| Media | `GlobalSystemMediaTransportControlsSessionManager` |
| Taskbar auto-hide | `SHAppBarMessage(ABM_SETSTATE)` |
| Taskbar hidden | Auto-hide, so its strip is given back, and `ShowWindow` on `Shell_TrayWnd`. `aura.exe --taskbar-guard` waits for the main process to end and undoes both |
| Start with Windows | `HKCU\...\Run` |
| Notifications | `UserNotificationListener`. Its change event needs a packaged app, so the write time of Windows' notification file is checked every 0.6 s and the listener is asked only when that moves |
| Player volume | `IAudioSessionManager2`, matched to the media session by app id or file name |
| Discord | Named pipe with overlapped reads, so it sleeps until Discord says something |
| Tokens at rest | `CryptProtectData`, tied to the Windows account |
| Clipboard | `AddClipboardFormatListener`. Formats such as `ExcludeClipboardContentFromMonitorProcessing` are respected |
| File changes | `ReadDirectoryChangesW` per drive, with folder times compared once at start |
| Image tools | `Windows.AI.MachineLearning` running ONNX models on the graphics card, or the processor |
| Tool keys | `RegisterHotKey`, given back while anything is fullscreen |
| Mixer | `IAudioEndpointVolume`, `ISimpleAudioVolume`, `IAudioMeterInformation`. Default device through `IPolicyConfig`, which Microsoft does not document |
| Wireless | `Windows.Devices.Radios` |
| Brightness | DDC/CI (`SetMonitorBrightness`) for displays, `IOCTL_VIDEO_SET_DISPLAY_BRIGHTNESS` for built-in panels |
| Power plan | `PowerSetActiveScheme` |
| Recorder | `Windows.Graphics.Capture`, WASAPI loopback, Media Foundation sink writer with the hardware H.264 encoder |
| Website blocking | `InternetSetOption` with a proxy auto-configuration script served on 127.0.0.1 |
| Installed apps | `Uninstall` registry keys and `PackageManager` |

## 5. Integration requirements

| Integration | Real route | What it needs from the user |
|---|---|---|
| Now playing (Spotify, browsers, any player) | Windows media sessions | Nothing |
| Player volume | Windows audio sessions | Nothing |
| Spotify playlists and queue | Spotify Web API with PKCE | Premium, a Spotify developer client ID and sign-in |
| Synced lyrics | LRCLIB (public, no key) | Opt-in, because it sends track names to a third party |
| Discord voice | Discord's local RPC over named pipe, sign-in with PKCE | A Discord application ID with Public Client on. No client secret. `rpc.voice.read` is restricted to approved apps and to accounts on the application's tester list, so for personal use you register your own app. A bot cannot supply this. |
| WhatsApp, Telegram | `UserNotificationListener` reading Windows toasts | Notification access in Windows settings, and the app's desktop version installed. Neither service offers a supported personal desktop-read API. |
| Weather | Open-Meteo, no key | A city chosen by the user |
| Wallpaper Engine | `-control` commands to choose, its `config.json` to follow | Wallpaper Engine installed |
| Lively | `livelycu` command line | Lively installed |

## 6. Database

SQLite in WAL mode at `%LOCALAPPDATA%\app.aura.desktop\aura.db`, versioned with `PRAGMA user_version`.

| Table | Purpose |
|---|---|
| `settings(id, json)` | One row holding the difference from defaults |
| `records(id, kind, json, created, updated)` | Widgets, tasks, habits, notes, countdowns, planner items. Indexed on `kind` |
| `log(id, kind, ref, day, value, at)` | Append-only history: habit checks, water, focus sessions, the cat's meals, and one `active` row a day with the minutes used. Indexed on `(kind, day)` |
| `monitors(key, name, last_seen)` | Every display ever seen, so its layout survives disconnection |
| `wallpapers(id, path, title, tags, favourite, imported)` | User state on top of the bundled library |
| `notes(id, win, app, title, body, message, at, read)` | Notification history, pruned by age. `win` is Windows' own id |
| `notify_apps(app, name, icon, allow, preview, sound, priority)` | What was decided for each app |
| `lyrics(key, synced, plain, instrumental, at)` | Answers from LRCLIB, including "none" |
| `secrets(key, value)` | Discord tokens, encrypted |
| `clips(...)` | Clipboard history. Text is encrypted |
| `canvases(id, name, paper, thumb, doc, ...)` | Drawings, one row each |
| `system_backup(key, value, captured)` | First-seen Windows values, written *before* AURA changes them |

Boards, board pictures, plans, the shelf, the reading list, recordings and window places are `records`. The pictures themselves
are files in `media\`, named by their contents, so the same picture is stored once and unused ones are cleared at start.

Backups are copies of `aura.db` made with `VACUUM INTO`, in `app.aura.desktop.backups` next to the data folder. Secrets, clips,
notifications, lyrics and `system_backup` are removed from each copy. A restore replaces the other tables in one transaction and
never touches those five.

The file index is a separate `files.db` (folders, names, sizes, dates), so it can be deleted without touching anything else.

## 7. Safety

- Anything changed in Windows (wallpaper, taskbar auto-hide, startup entry, power plan, proxy setting) is recorded in `system_backup` first and restored by
  `aura.exe --restore-system`, which the uninstaller runs.
- The installer replaces Tauri's "is it running" check (`installer-running.nsh`), because antivirus programs that hold new files
  open made upgrades and uninstalls stop silently.
- Exports leave out notes, pictures, the weather city and dock items. Imports cannot set startup, the taskbar or dock items.
- Lyrics, Discord and notifications are each off until switched on here, and an imported file cannot switch them on.
- Notification text stays in the local database. Text hidden for an app is never written.
- Test builds only look at a made-up set of apps and their own player (`AURA_NOTIFY_ONLY`, `AURA_MEDIA_ONLY`), so tests never read or send anything real.
- Shell launches take a known pinned item or an item from the Windows app list, never a raw command line.
- AURA never asks for administrator rights. An uninstaller it starts may ask for its own.
- Website blocking uses a proxy script instead of the hosts file: that needs no administrator rights, can follow a schedule, covers
  subdomains and is undone by one setting. Only listed sites are sent to the script's address. AURA refuses to touch a proxy that is
  already set up, and puts the old setting back when a block ends, on exit, on sign-out, and at the next start after a crash.
- The only files AURA deletes outside its own folder are ones untouched for a week in the temporary, crash report and shader cache
  folders, after a click. Links are never followed. Large files can only be shown in File Explorer.
- The clipboard and the file index are off until switched on, and an imported file cannot switch them on.
- `AURA_HANDS_OFF` in test builds stops every change to the PC and lists what would have been done.

## 8. Roadmap

1. **Foundation**: surfaces, monitors, store, theme engine, wallpaper, tray, startup, settings shell.
2. **Main desktop**: dock, notch, widgets, companion, edit mode, Windows media sessions, focus timer.
3. **Integrations**: lyrics, player volume, Discord RPC, notification listener, toast surface.
4. **Productivity**: clipboard, indexed file search (a directory walk, then change watching), boards, canvas, planner, image tools (ONNX).
5. **Utilities**: volume mixer, quick settings, storage, apps, recording, site blocking, full gaming mode.
6. **Completion**, still open: testing on several real displays, code signing, updates.
7. **Everyday**: search box, calendar on the dock, backups, speed check, and a cat with things to earn.
