# AURA checklist

Every feature in the brief, with its real state. Updated 2 January 2027.

- **Done**: works, and was exercised in the running app.
- **Partial**: some of it works. The note says what is missing.
- **Untested**: written, but not confirmed in real use.
- **Not built**: nothing exists beyond a label in settings.

Phases 1 to 5 are built. Phase 6 is partly done: what is left is marked below.

## Foundation

| Feature | State | Note |
|---|---|---|
| Native app, tray, settings persistence | Done | Tauri 2, Rust, React, SQLite |
| Start with Windows | Done | Off until you turn it on |
| Transparent windows, click-through | Done | Hit-tested against Windows itself |
| Widgets survive Show desktop (Win+D) | Done | |
| Recovery when Explorer restarts | Partial | Tested by closing the windows and sending Explorer's own message. Explorer itself was not killed |
| Multiple monitors | Untested | Built with per-display layout, scale and wallpaper. Only one display was available, so only the placement maths was tested |
| DPI scaling | Untested | Placement is tested from 100% to 300%. The running app was only seen at 100% |
| Low processor and memory use | Done | See the measurements below |
| Installer, upgrade in place, uninstaller that restores Windows | Done | 0.2.0 was installed over 0.1.0 with its data kept. Silent and update runs only: the installer's own pages were not clicked through. The uninstaller was last run with the phase 3 installer, whose scripts have not changed since |
| Updates: look on GitHub, install on request | Done | An installed copy updated itself to 0.2.0 from a local page: found, downloaded, closed, installed, opened again, data unchanged. Older, altered and wrongly signed installers are refused. Versions before 0.2.0 have no update button |
| Code signing | Not built | Needs a paid certificate. Windows will warn about an unknown publisher |

## Desktop and widgets

| Feature | State | Note |
|---|---|---|
| Move, add, remove with undo, no accidental overlap | Done | |
| Resize, hide, arrow-key moves | Done | |
| Positions kept after restart | Done | |
| Clock in eight styles, moon, tasks, habits, focus, weather, music | Done | Exercised live |
| Week planner, water, countdown, calendar, notes, system | Done | |
| Battery | Untested | This PC has none. The widget says so |
| Photos | Done | Prints, a board of three, or a slideshow |
| Lyrics, messages, notifications and Discord call widgets | Done | See the connections section for what each was tested against |
| Reminders, clipboard, volume, storage, reading list | Done | |
| File shelf | Partial | Dropping, opening and missing files are tested with a made-up drop. Dragging a real file in or out with the mouse was not tried |

## Themes, wallpapers, materials

| Feature | State | Note |
|---|---|---|
| 18 looks, each with its own scene, colours, glass, movement and cat | Done | The type, dock and notch are now shared by all of them |
| Looks page: looks, dock size, material, what is on the desktop, pointer, movement, wallpapers | Done | Every control pressed by a test |
| 26 bundled wallpapers | Done | Rendered in Blender for this project |
| Search, favourites, import, fill, fit, crop | Done | Crop position was not checked by eye |
| Fourteen materials with six sliders | Done | Nine on the Looks page, the other five under Fine-tune the glass |
| Coloured mouse pointer | Partial | The arrow and the hand. Lasts while AURA runs, and the Windows pointers are never changed. Drawing them is tested; handing them to Windows was not, because that would change the pointer of whoever is using the PC |
| Movement over any wallpaper: calm, rain, snow, fog, fireflies, petals | Done | Drawn over the picture or video |
| Glass over other apps | Partial | Shows frosted wallpaper, as Windows 11 Mica does, not the app behind |
| Wallpaper Engine: AURA follows what it shows, and can choose for it | Partial | Changes are tested against a made-up Steam folder, never by switching a real wallpaper. Starting it quietly uses a switch its own help does not mention. With several displays the first one is followed, and a playlist only when Wallpaper Engine saves its settings |
| Glass takes its colours from the live wallpaper | Done | By itself, a few seconds after the wallpaper changes, first from its preview and within about twelve seconds from the real picture. A look chosen by hand counts until the next change, and Colours on the Looks page turns it off. Tested with a picture in place of the real desktop; reading the real one was checked by hand on one PC |
| See-through glass on widgets, dock and windows | Done | The desktop shows through, out of focus, with its light parts held back. Text contrast is worked out for white, yellow and green pictures in a test. With a live wallpaper it is a still, taken again every minute if the picture has moved |
| Lively | Untested | Not installed here |
| Video wallpapers drawn by AURA | Done | MP4, M4V, MOV, WebM, MKV and WMV that Windows can decode. Checked on the real desktop: behind the icons, in front of the Windows wallpaper, and gone without a trace afterwards. No sound. The glass shows a still picture of the video. Two displays are untested |

## Notch, dock, companion

| Feature | State | Note |
|---|---|---|
| Notch: nine tabs for call, music, sound, timer, tasks, clipboard, files, games and more | Done | The call tab only during a call, the games tab only when there are some |
| Notch: thins to a line over a maximised program | Done | Not during a call or a recording |
| Notch: live lyrics | Done | |
| Notch: notifications with sender, preview and dismiss | Done | Chosen under Notifications, Show in |
| Notch: Discord call, who is speaking, mute, deafen, leave | Done | Tested against a stand-in for Discord, and seen in a real call. Mute, deafen and leave were only pressed against the stand-in |
| Dock: pins, running apps, menus, reorder, magnify, four edges, auto-hide | Done | |
| Dock: hides while a program is maximised, returns when the pointer reaches the edge | Done | Tested with AURA's own window and with another program's |
| Dock: starting a pinned app, switching to an open one | Done | Store apps pinned by their file are turned into pins to the app. The lookup is tested, the click was not. Steam, and games from Steam, Epic and Riot, are pinned as what starts them: the lookup was checked against a real PC, starting them was not |
| Dock: drop a file to pin it | Done | Tested with a made-up drop |
| Dock: folders that open above it | Done | The first 60 files, newest first or by name. Dragging a file out with the real mouse was not tried |
| Dock: how many notifications are waiting | Done | Counts what Windows passes on, which can differ from the number inside the app. Needs notifications turned on |
| Dock: a bell beside the date with everything apps have sent | Done | Grouped by app, with open, dismiss, clear and do not disturb. Do not disturb holds back AURA's pop-ups only, not the banners Windows shows. Tested with made-up apps on all four edges |
| Dock: icons only, without the bar behind them | Done | Settings, Dock |
| Windows taskbar hidden while AURA runs | Done | Comes back when AURA closes, and a second small process brings it back if AURA crashes. The tray goes with it |
| 15 cats: walk, sit, nap, work, celebrate, drag, pet, feed, follow | Done | |
| Dock: date and time, opening a month with your plans | Done | Tasks can be ticked off there. Adding a plan is done in the planner, because the dock never takes the keyboard |
| Feeding by hand: choose a food, drag it anywhere, and the cat comes to eat it | Done | From the notch, the Cat page, or a right-click on the cat. Tested with made-up dragging on one display |
| Gravity for the cat: it drops when let go, lands on the floor or the dock, and never stands in the air | Done | Can be turned off in the Cat settings, and then it stays where it is put. Only the dock and the bottom of the screen hold it, not the edges of windows |
| The cat eats properly: sniffs, empties the bowl, licks, washes its face | Done | Also stretches after a nap, grooms, and plays with its toy |
| Food, toys, beds and clothes that unlock with time | Done | 16 things over about seven weeks of normal use. The counting of minutes is tested in the database, not by waiting |
| The cat says who messaged | Done | Needs notifications. Windows does not pass on the sender's photo, so initials are shown |

## Music, Discord, messages, notifications

| Feature | State | Note |
|---|---|---|
| Now playing and controls, from any Windows player | Done | No sign-in |
| Seek, pause, track card on change | Done | |
| Shuffle, repeat | Done | Tested with a silent test player |
| Volume of the player | Done | The same volume the Windows mixer shows |
| Synced lyrics in a widget and the notch | Done | From LRCLIB. Off until you turn it on. Choosing a line jumps there. Songs it does not know say so |
| Spotify sign-in: playlists, queue | Partial | Tested against a stand-in for Spotify's service, not with a real account. Needs Premium and your own Spotify application |
| Notification cards: icon, sender, text, time, dismiss, slide-in, four corners | Done | Tested with real Windows notifications from made-up apps |
| History, unread, clear (in Windows too), kept 1, 7 or 30 days | Done | |
| Per app: mute, hide text, sound, priority | Done | Hidden text is not saved |
| Held back during focus sessions | Done | |
| Sounds | Untested | Three are included. They were not played, so nobody has judged them |
| Sender's own picture | Not possible | Windows does not pass it on, so the app's icon is shown |
| Avoiding double notifications | Partial | AURA explains Do not disturb and opens that page. It does not change the setting |
| WhatsApp, Telegram | Untested | Neither is installed here. They arrive through the same route as the apps tested |
| Opening the exact chat | Not possible | Windows only allows opening the app |
| Discord: channel, server, people, speaking, mute, deafen, leave | Partial | Everything works against a stand-in built from Discord's documentation. The real Discord app answered the first step. A real call needs your own application ID |
| Discord sign-in without a client secret, encrypted on this PC | Partial | As above |

## Productivity

| Feature | State | Note |
|---|---|---|
| Focus timer with sessions, breaks, history and companion reactions | Done | |
| Mood boards: many boards, drag in, rearrange, notes, tags, search, delete with undo, export | Done | |
| Mood boards: save from websites | Done | By link, by picking from a page, or by dragging from a browser. Pages that only load pictures for signed-in visitors need dragging |
| Image tools: background removal, 2x and 4x enlarging, before and after, save, copy | Done | Runs on this PC's graphics card, or slower without one. The save dialog itself was not clicked |
| Image tools: optional detailed cut-out model (170 MB) | Done | Downloaded, stopped, checked and used from inside the app |
| Infinite canvas: pen, pencil, eraser, shapes, text, pictures, undo, zoom, six papers, autosave | Done | Pen pressure needs a tablet, so it is untested |
| File search: seven categories, details, preview, open, show in folder | Done | Off until you turn it on. Names only, never contents. First list of 870,000 names took 93 s at low priority, later starts 14 s |
| Clipboard history: 24 items, pictures, pins, search, clear | Partial | Off until you turn it on. Each part is tested, but never against your real clipboard |
| Clipboard privacy: encrypted, skips what password managers mark, apps to ignore, pause | Done | |
| Weekly planner: events, tasks, reminders, pictures, categories, drag between days | Done | |
| Reminder cards, also with every window closed | Done | |
| Keys that open tools from any app | Partial | Registered and tested inside AURA. The real key press was not tried |

## Windows utilities

| Feature | State | Note |
|---|---|---|
| Restore everything AURA changed | Done | Wallpaper, taskbar auto-hide, startup entry, power plan and proxy setting |
| Volume mixer: each program, speakers, microphone, mute, live levels | Done | Tested on real devices by setting what was already set |
| Choosing the audio device | Partial | Same test. Microsoft has no documented way, so AURA uses the one its own sound page uses. If that ever stops working AURA says so |
| Wi-Fi and Bluetooth switches | Untested | Windows reports both radios and allows the switch. They were not actually switched |
| Night light | Partial | Shown, and opens the Windows page. Windows gives other programs no way to switch it |
| Brightness | Untested | This display does not answer over its cable, so no slider appears here. Built for displays that do, and for laptops |
| Storage: drives, folder map, kinds, largest files | Done | 1.7 million files added up in 62 s at low priority |
| Storage: clean-up of old temporary files and crash reports | Done | Only files untouched for a week. Tested in a made-up folder, never run on your real one. The Recycle Bin is only opened, not emptied |
| Apps: list, details, open | Done | |
| Apps: uninstall | Untested | Starts the program's own uninstaller after asking. Nothing was uninstalled |
| Application clean-up | Partial | Sort apps by size or date and uninstall, and a link to the Windows startup list. Leftovers are found only for programs uninstalled from AURA, only in folders with exactly their name, and go to the Recycle Bin. The registry is not searched. Moving a folder to the Recycle Bin and back was tested with a scratch folder |
| Screen recorder: any display, 30 or 60 fps, sound, microphone, pointer, folder | Partial | Encoding, sound timing and capture of the real screen were each tested. A full recording of your real screen was not made, for your privacy |
| Website blocking: now, by schedule, in focus sessions | Partial | Rules tested in a real browser. The switch to your real proxy setting was only tested by writing back its own value. Does not apply to browsers or VPNs with their own proxy |
| Gaming mode: notifications held back, priority only, or shown | Partial | The rules are tested. No notification was sent during a real game |
| Gaming mode: notch hidden in games | Done | The default. Seen with the fullscreen state switched on by the test |
| Gaming mode: Discord call and music in the small notch | Done | A choice in Settings → Games → While playing. Draws nothing when there is nothing to show. Seen with the fullscreen state switched on by the test |
| Gaming mode: dock hides, notch ignores clicks | Done | Tested with a fullscreen window, not a game. Nothing can draw over exclusive fullscreen |
| Performance mode: high performance power plan, always or in games | Partial | The rules and the plan list are tested. The plan was not really switched |

## Games

| Feature | State | Note |
|---|---|---|
| Installed games from Steam, Epic, Riot and Roblox, found by themselves | Done | Checked against a real PC for Steam, Riot and Roblox, and with made-up files for Epic. Xbox, GOG, EA, Ubisoft and Battle.net games have to be added by hand |
| Steam covers, last played and hours | Done | Read from Steam's own files on this PC. Nothing is looked up online. Other games show their icon |
| Playing one from the widget, the notch, the search box or settings | Partial | Each click was followed up to handing the game's address to Windows. No real game was started by a test |
| Going to a game that is already open, and marking it as playing | Partial | Tested with a small Windows program in place of a game |
| Hours for games outside Steam | Partial | Counted by AURA while it runs, from when it first sees the game |
| Favourites, hiding, adding your own | Done | Programs from Steam that are not games are left out by themselves, and can be shown |

## Settings

| Feature | State | Note |
|---|---|---|
| All 18 sections, plus Tools | Done | |
| Export and import | Done | Files never carry pinned programs, your city, your Discord ID, or startup and taskbar choices, and can never set them or switch on lyrics, Discord or notifications. Notes stay out of files and survive an import |
| One search box for settings, apps, looks, wallpapers, cats, widgets, tools, tasks, plans, boards, Windows settings and files | Done | Files need the file list to be on. Also does sums, timers and reminders. Web search only when you choose it |
| Backups: daily, by hand, before large changes, restore | Done | Kept beside AURA's data, on the same drive, so they do not help if the drive itself fails. The daily one is tested by its rules, not by waiting a day. Videos over 60 MB are left out |
| Speed check with suggestions and undo | Done | Measures AURA only, not the rest of the PC |
| Reduced motion | Done | Stops effects and movement |

## Measurements

One 1920 by 1080 display at 240 Hz, i7-12700KF, debug build, all surfaces on.

| State | Processor | Memory |
|---|---|---|
| Desktop idle, effects at 30 frames a second and the companion on | About 10% of one thread, 0.5% of the PC | 165 MB |
| The same with effects at 20, and at 60 | About 6%, and 20 to 27% | The same |
| The same with effects off | About 1.3% of one thread | The same |
| Lyrics playing, a Discord call and notifications on | About 16% of one core, 0.8% of the PC | 212 MB |
