// Pictures of every state of the notch, the dock and the cat, over the wallpaper. Usage: node parade.mjs <dir>
import { surfaces, sleep } from './cdp.mjs';
const out = process.argv[2];
const s = await surfaces();
const { notch, dock, desktop } = s;
const invoke = (c, a = {}) => desktop.js(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(c)}, ${JSON.stringify(a)})`);
const set = (patch) => invoke('settings_patch', { patch });
const mock = (p) => fetch(`http://127.0.0.1:9390${p}`).then((r) => r.text());
const away = async () => { await notch.mouse('mouseMoved', 5, 270); await sleep(1500); };
const open = async () => { await notch.mouse('mouseMoved', 480, 3); await sleep(900); };
const tab = async (n) => { await notch.press(`[role=tab][aria-label="${n}"]`); await sleep(700); await notch.shot(`${out}/n-${n.replace(/ /g, '')}.png`); };
const part = process.argv[3] ?? 'tabs';
if (part === 'tabs') {
await set({ notch: { idle: 'capsule' }, music: { lyrics: false }, discord: { enabled: false } });
await away(); await notch.shot(`${out}/n-rest.png`);
await open(); for (const n of ['Music', 'Sound', 'Focus timer', 'Today', 'Clipboard', 'File shelf', 'More']) await tab(n);
await away();
await invoke('focus_start', { mode: 'work', minutes: 25, day: '2027-01-01', label: '' }); await sleep(600); await notch.shot(`${out}/n-restfocus.png`);
await open(); await tab('Focus timer'); await away(); await invoke('focus_reset');
await dock.shot(`${out}/dock.png`); await desktop.shot(`${out}/desktop.png`); await s.companion.shot(`${out}/cat.png`);
}
if (part === 'live') {
  const { writeFileSync } = await import('node:fs'); const { execFileSync, spawnSync } = await import('node:child_process');
  const tmp = `${execFileSync('cygpath', ['-m', '/tmp']).toString().trim()}/aura-player`;
  await set({ notch: { idle: 'capsule' }, notifications: { enabled: true, place: 'notch', seconds: 20 }, discord: { enabled: true, clientId: '123456789012345678' } });
  writeFileSync(`${tmp}/cmd.txt`, 'Top|Playboi Carti|133|46'); await sleep(2500);
  await away(); await sleep(2500); await notch.shot(`${out}/n-restmusic.png`); await open(); await tab('Music'); await away();
  await mock('/reset'); await mock('/approve?on=1'); await sleep(1500); await invoke('discord_do', { action: 'sign-in' });
  await open(); for (let i = 0; i < 60 && !(await notch.at('[role=tab][aria-label="Call"]')); i++) await sleep(150); await away();
  await mock(`/do?evt=SPEAKING_START&data=${encodeURIComponent(JSON.stringify({ user_id: '2' }))}`); await sleep(600);
  await notch.shot(`${out}/n-restcall.png`); await open(); await tab('Call'); await away();
  spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'tools/test/toast.ps1', '-App', 'Aura.Test.Mail', '-Name', 'Mail Test', '-Title', 'mia', '-Body', 'wait what is that desktop??', '-Tag', 'm9']);
  await sleep(2500); await notch.shot(`${out}/n-note.png`);
  await invoke('discord_do', { action: 'sign-out' }); await set({ notifications: { enabled: false, place: 'corner', seconds: 6 }, discord: { enabled: false } });
}
if (part === 'materials') {
  const was = (await invoke('settings_get')).material, kept = await invoke('records_list', { kind: 'widget' }), key = kept[0]?.monitor ?? (await invoke('monitors_list'))[0].key;
  for (const r of kept) await invoke('record_delete', { kind: 'widget', id: r.id });
  const pics = []; for (const id of ['deep-space', 'neon-rain', 'snowfall']) pics.push(await invoke('wallpaper_thumb', { id }));
  const put = (id, kind, x, y, w, h, config = {}) => invoke('record_put', { kind: 'widget', id, data: { kind, monitor: key, x, y, w, h, rw: 1920, rh: 1080, config } });
  await put('p1', 'clock', 24, 24, 330, 150); await put('p2', 'music', 24, 190, 330, 172); await put('p3', 'photos', 24, 380, 330, 220, { style: 'board', images: pics });
  for (const k of ['frosted', 'clear', 'dark', 'metallic', 'champagne', 'pearl', 'blush', 'aurora', 'neon']) { await set({ material: { kind: k } }); await sleep(1000); await desktop.shot(`${out}/m-${k}.png`); }
  for (const p of ['p1', 'p2', 'p3']) await invoke('record_delete', { kind: 'widget', id: p }); for (const { id, ...data } of kept) await invoke('record_put', { kind: 'widget', id, data });
  await set({ material: was });
  await invoke('settings_open', { page: 'themes' }); await sleep(2200); const w = (await surfaces()).settings; await w.shot(`${out}/p-looks.png`, false); w.close();
}
if (part === 'pages') {
  for (const p of ['companion', 'themes', 'focus', 'general', 'dock', 'widgets', 'performance']) { await invoke('settings_open', { page: p }); await sleep(1700); const w = (await surfaces()).settings; await w.shot(`${out}/p-${p}.png`, false); if (w.logs.length) console.log(p, w.logs); w.close(); }
  await invoke('tool_open', { id: 'quick' }); await sleep(1800); const q = (await surfaces()).quick; await q?.shot(`${out}/p-quick.png`, false); await q?.js(`window.__TAURI_INTERNALS__.invoke('plugin:window|close')`).catch(() => {});
}
console.log(notch.logs, dock.logs, desktop.logs, s.companion.logs); process.exit();
