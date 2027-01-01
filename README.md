<img src="assets/icon.svg" width="64" height="64" alt="">

# AURA

A desktop environment that sits on top of Windows: wallpaper, widgets, dock, notch and a pixel companion, all drawn from one
theme. Windows keeps running underneath, and uninstalling puts back everything AURA changed.

What works and what does not is listed feature by feature in [docs/CHECKLIST.md](docs/CHECKLIST.md). How it is built is in
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Install

After building, run `src-tauri/target/release/bundle/nsis/AURA_0.1.0_x64-setup.exe`. It is not code signed yet, so
Windows SmartScreen will ask before the first run. No administrator rights are needed.

Right-click the tray icon to edit the desktop, hide everything, open settings or quit.

## Tools

Open them from the tray icon, the dock, or Settings, Tools, where each can also have its own keys.

| Tool | What it does | Keys |
|---|---|---|
| Search files | Finds files by name as you type | Win+Alt+S |
| Clipboard | The last 24 things you copied | Win+Alt+V |
| Quick settings | Wi-Fi, Bluetooth, brightness, every volume | Win+Alt+Q |
| Mood boards, Canvas, Image tools, Planner | | |
| Storage | What fills your drives, and cleaning up leftovers | |
| Apps | Everything installed: open, look up, uninstall | |
| Screen recorder | A display with sound, to an MP4 | |
| Website blocking | Now, on a schedule, or while you focus | |

File search, the clipboard history and website blocking are off until you turn them on.

## Connections

Each is off until you turn it on in Settings.

- **Lyrics** come from LRCLIB, which receives the title, artist, album and length of what you play.
- **Notifications and messages** are read from Windows and stay on this PC. Turn on Do not disturb in Windows if you do not want
  its banners as well.
- **Discord** needs a free application that you create. Settings, Discord lists the four steps.

## Build

Needs Node 22, Rust with the MSVC toolchain, and WebView2 (part of Windows 11).

```
npm install
npm run tauri dev      # with live reload
npm run tauri build    # installer
```

## Check

```
npm test                          # layout, time, lyrics, messages and contrast
cd src-tauri && cargo test        # settings, monitors, notifications, lyrics, Discord
bash tools/test/quiet.sh <dir>    # everything that can run unseen, on an invisible Windows desktop
```

`tools/test/installer.ps1` installs, runs and uninstalls the release build, also unseen.

`tools/test/native.ps1` and `explorer.ps1` check click-through, Show desktop, fullscreen and recovery. They need the real
desktop, so they minimise your windows for a moment.

Test builds use their own data folder (`app.aura.desktop.dev`), so they never touch your real setup.

## Put Windows back by hand

```
aura.exe --restore-system
```

Restores your wallpaper, taskbar setting, startup entry, power plan and proxy setting. The uninstaller and the button in Settings, System do the same.

## Made with

Background removal: [U²-Net](https://github.com/xuebinqin/U-2-Net) (Apache 2.0). Enlarging:
[Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN) (BSD 3-Clause), converted by `tools/models/realesrgan_to_onnx.py`. Pen strokes:
[perfect-freehand](https://github.com/steveruizok/perfect-freehand) (MIT). Icons: Phosphor (MIT). Typefaces: Lexend, Fraunces and
Pixelify Sans (SIL Open Font License). Weather: Open-Meteo (CC BY 4.0). Lyrics: LRCLIB.
