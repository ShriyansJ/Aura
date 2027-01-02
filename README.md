<div align="center">

<img src="docs/images/icon.png" width="96" alt="">

# AURA

**A whole new desktop on top of Windows.**<br>
Widgets, a dock, a notch and a small cat, all dressed in one look that changes with a click.

![Windows 11](https://img.shields.io/badge/Windows-11-7c3aed?style=flat-square) ![Tauri 2](https://img.shields.io/badge/Tauri-2-c2417f?style=flat-square) ![Rust](https://img.shields.io/badge/Rust-d9663f?style=flat-square) ![React and TypeScript](https://img.shields.io/badge/React-TypeScript-3b82c4?style=flat-square)

[Looks](#one-click-new-pc) · [Notch](#the-notch) · [Cats](#fifteen-cats) · [Tools](#tools) · [Install](#install) · [What works](docs/CHECKLIST.md)

<img src="docs/images/desktop.webp" alt="AURA's desktop at dusk: widgets down both sides, a notch at the top, a dock at the bottom and a calico cat sitting on it">

</div>

Windows keeps running underneath. AURA saves every setting it changes and puts it back when you uninstall.

## One click, new PC

Eighteen looks. Each one brings its own wallpaper, colours, glass and cat, with petals, rain, snow or stars drifting by.

<table>
<tr>
<td width="50%"><img src="docs/images/look-neon.webp" alt="Neon Rain with neon panels"></td>
<td width="50%"><img src="docs/images/look-crimson.webp" alt="Crimson Forest with champagne panels"></td>
</tr>
<tr>
<td><img src="docs/images/look-snow.webp" alt="Snowfall with crystal panels"></td>
<td><img src="docs/images/look-space.webp" alt="Deep Space with metal panels and a chrome clock"></td>
</tr>
</table>

Or mix your own: panel material, dock size, widgets, pointer colour, falling rain or snow, and any picture or video of yours as the wallpaper. Videos play behind your icons without sound, and pause while a window covers them.

<img src="docs/images/looks.webp" alt="The Looks page in settings">

<details>
<summary><b>Nine materials, side by side</b></summary>
<br>
<img src="docs/images/materials.webp" alt="The clock in Glass, Crystal, Midnight, Metal, Champagne, Pearl, Blush, Aurora and Neon">
</details>

## The notch

It rests at the top of the screen and opens when you point at it. Music, sound, a focus timer, today's tasks, the clipboard and a shelf for files each have a tab. Calls and messages show up by themselves.

<img src="docs/images/notch.webp" alt="The notch at rest, playing music, in a call, and showing a message">

## Fifteen cats

<div align="center">
<img src="docs/images/cats.webp" alt="Fifteen pixel cats walking, napping, eating, working and celebrating">
</div>

One lives on your dock. It walks about, naps, works while you focus, celebrates when you finish, and tells you who messaged. Pet it, give it a name, or pick it up and let it drop. To feed it, right-click it and drag a bowl to the floor: it hops down, trots over and eats. The longer you use AURA, the more food, toys, beds and clothes it gets.

<details>
<summary><b>Choosing a cat</b></summary>
<br>
<img src="docs/images/cat.webp" alt="The Cat page in settings">
</details>

## The dock

- Pin programs, folders and files. Folders open above the dock.
- It slides away while a program is maximised, and returns when the pointer touches the edge of the screen.
- Click the date for the month, with your plans for each day.
- It can stand in for the Windows taskbar, which comes back when AURA closes, even after a crash.

## Games

AURA finds what you have installed from Steam, Epic, Riot and Roblox, and starts it with one click from a widget, the notch or the search box. Steam covers, hours and when you last played come from Steam's own files on your PC, so nothing is looked up online. Anything else can be added by hand.

## Widgets

Twenty-seven of them, moved and resized freely:

> Clock · Weather · Music · Lyrics · Spotify · Messages · Notifications · Discord call · Focus timer · Tasks · Habits · Week planner · Reminders · Clipboard · Water · Countdown · Moon · Calendar · Photos · Notes · System · Volume · Storage · File shelf · Reading list · Battery · Games

## Search and backups

- One box in Settings finds settings, apps, looks, wallpapers, widgets, files and plans. It also does sums, timers and reminders. Press Ctrl+F there, or just type.
- AURA backs itself up once a day, and before anything large such as an update. Settings, General lists the copies and brings one back. They stay on this PC, in `%LOCALAPPDATA%\app.aura.desktop.backups`.
- Settings, Performance has a speed check, which measures what AURA uses on your PC and suggests what would suit it better.

## Tools

Open them from the tray icon, the dock, or Settings, Tools, where each can also have its own keys.

| Tool | What it does | Keys |
|---|---|---|
| Search files | Finds files by name as you type | Win+Alt+S |
| Clipboard | The last 24 things you copied | Win+Alt+V |
| Quick settings | Wi-Fi, Bluetooth, brightness, every volume | Win+Alt+Q |
| Mood boards | Pictures from your PC and the web, with notes, tags and search | |
| Canvas | Draw, write and place pictures without edges | |
| Image tools | Removes backgrounds and enlarges pictures, on this PC | |
| Planner | Your week, with events, tasks and reminders | |
| Storage | What fills your drives, and cleaning up leftovers | |
| Apps | Everything installed: open, look up, uninstall | |
| Screen recorder | A display with sound, to an MP4 | |
| Website blocking | Now, on a schedule, or while you focus | |

File search, the clipboard history and website blocking are off until you turn them on.

## Connections

Each is off until you turn it on in Settings.

- **Lyrics** come from LRCLIB, which receives the title, artist, album and length of what you play.
- **Notifications and messages** are read from Windows and stay on this PC. Turn on Do not disturb in Windows if you do not want its banners as well.
- **Spotify** playlists and what is up next need Premium and a free application that you create. Settings, Music lists the four steps. Playing and skipping work without it.
- **Discord** needs a free application that you create. Settings, Discord lists the four steps.

## Install

Download the installer from the [latest release](https://github.com/ShriyansJ/Aura/releases/latest) and run it, or [build it](#build) yourself. It is not code signed, so Windows SmartScreen asks before the first run. No administrator rights are needed.

From 0.2 on, AURA looks for a newer version once a day and puts a dot on its dock button. It installs only when you choose Update now in Settings, and accepts only installers signed with its own key. The daily look can be turned off there.

Right-click the tray icon to edit the desktop, hide everything, open settings or quit.

> [!NOTE]
> AURA is version 0.3. The [checklist](docs/CHECKLIST.md) says feature by feature what works, what is only partly tested and what is not built. Discord calls and Spotify playlists, for two, have been tested against stand-ins and not yet for real.

## Build

Needs Node 22, Rust with the MSVC toolchain, and WebView2 (part of Windows 11).

```
npm install
npm run tauri dev      # with live reload
npm run tauri build    # installer
```

`tools/release.sh` builds the signed installer and the `latest.json` that installed copies look for. It needs the signing key, which is not in this repository.

How it is put together is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

<details>
<summary><b>Running the checks</b></summary>
<br>

```
npm test                          # layout, time, lyrics, messages and contrast
cd src-tauri && cargo test        # settings, monitors, notifications, lyrics, Discord
bash tools/test/quiet.sh <dir>    # everything that can run unseen, on an invisible Windows desktop
```

`tools/test/installer.ps1` installs, runs and uninstalls the release build, also unseen.

`tools/test/behind.ps1` plays a clip behind the real desktop icons for a few seconds.

`tools/test/native.ps1` and `explorer.ps1` check click-through, Show desktop, fullscreen and recovery. They need the real desktop, so they minimise your windows for a moment.

Test builds use their own data folder (`app.aura.desktop.dev`), so they never touch your real setup.

`bash tools/showcase.sh` retakes the pictures on this page. They are AURA's own windows filled with made-up content and laid over the wallpaper.

</details>

<details>
<summary><b>Putting Windows back by hand</b></summary>
<br>

```
aura.exe --restore-system
```

Restores your wallpaper, pointer, taskbar setting, startup entry, power plan and proxy setting. The uninstaller and the button in Settings, System do the same.

</details>

## Made with

The wallpapers are rendered in Blender, and the cats and pointers are drawn pixel by pixel, all for AURA.

Background removal: [U²-Net](https://github.com/xuebinqin/U-2-Net) (Apache 2.0). Enlarging: [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN) (BSD 3-Clause), converted by `tools/models/realesrgan_to_onnx.py`. Pen strokes: [perfect-freehand](https://github.com/steveruizok/perfect-freehand) (MIT). Icons: Phosphor (MIT). Typefaces: Lexend, Fraunces and Pixelify Sans (SIL Open Font License). Weather: Open-Meteo (CC BY 4.0). Lyrics: LRCLIB.
