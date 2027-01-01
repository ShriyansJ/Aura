// Takes the pictures for the README from the running test build, filled with made-up content. It replaces the test
// data, so tools/showcase.sh runs it on a copy. Usage: node showcase.mjs <dir>
import { writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { surfaces, sleep } from './cdp.mjs';
const out = process.argv[2];
let s = await surfaces();
const { desktop, notch, dock, companion } = s;
const invoke = (c, a = {}) => desktop.js(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(c)}, ${JSON.stringify(a)})`);
const set = (patch) => invoke('settings_patch', { patch });
const mock = (p) => fetch(`http://127.0.0.1:9390${p}`);
const info = {};
const day = (n) => { const d = new Date(Date.now() + n * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const until = async (f, ms = 9000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return true; await sleep(150); } return false; };

for (const kind of ['widget', 'task', 'habit']) for (const r of await invoke('records_list', { kind })) await invoke('record_delete', { kind, id: r.id });
const aura = (target, title) => ({ id: target, kind: 'aura', target, title });
await set({
  general: { reducedMotion: false }, appearance: { accent: null, radius: null, display: null, clock: null },
  wallpaper: { engine: 'aura', id: null }, desktop: { enabled: true, effects: true, effect: null, effectsDensity: 0.5 },
  weather: { place: 'Kyoto', lat: 35.01, lon: 135.77 }, music: { lyrics: false }, discord: { enabled: false }, notifications: { enabled: false },
  companion: { enabled: true, character: null, name: '', wander: false, pos: null, size: 3 },
  notch: { enabled: true, idle: 'capsule' },
  dock: { enabled: true, edge: 'bottom', iconSize: 48, autoHide: false, showRunning: false, panel: true, badges: false, items: [aura('settings', 'AURA'), aura('search', 'Search files'), aura('boards', 'Mood boards'), aura('canvas', 'Canvas'), aura('images', 'Image tools'), { id: 'sep', kind: 'separator', title: '', target: '' }, { id: 'ex', kind: 'app', title: 'File Explorer', target: 'shell:AppsFolder\\Microsoft.Windows.Explorer' }, aura('planner', 'Planner'), aura('record', 'Screen recorder'), aura('clipboard', 'Clipboard'), { id: 'sep2', kind: 'separator', title: '', target: '' }, { id: 'bin', kind: 'shell', title: 'Recycle Bin', target: 'shell:RecycleBinFolder' }] },
});
const tmp = `${execFileSync('cygpath', ['-m', '/tmp']).toString().trim()}/aura-player`;
writeFileSync(`${tmp}/cmd.txt`, 'Paper Lanterns|The Night Ferry|214|82');
for (const [i, [text, done]] of [['Water the plants', false], ['Send the sketches', false], ['Call Grandma', false], ['Book the train', true]].entries()) await invoke('record_put', { kind: 'task', id: `t${i}`, data: { text, done } });
for (const [i, name] of ['Read', 'Stretch', 'Draw'].entries()) {
  await invoke('record_put', { kind: 'habit', id: `h${i}`, data: { name } });
  for (let d = 0; d < 7; d++) if ((d * 3 + i * 5) % 4) await invoke('log_add', { kind: 'habit', reference: `h${i}`, day: day(-d), value: 1 });
}
const key = (await invoke('monitors_list'))[0].key;
const put = (kind, x, y, w, h, config = {}) => invoke('record_put', { kind: 'widget', id: `w-${kind}`, data: { kind, monitor: key, x, y, w, h, rw: 1920, rh: 1080, config } });
const pictures = []; for (const id of ['sakura-dreams', 'deep-space', 'neon-rain']) pictures.push(await invoke('wallpaper_thumb', { id }));
await put('clock', 32, 32, 340, 152); await put('music', 32, 200, 340, 172); await put('habits', 32, 388, 340, 200);
await put('photos', 1548, 32, 340, 226, { style: 'board', images: pictures }); await put('weather', 1548, 274, 340, 148); await put('tasks', 1548, 438, 340, 210);

const away = async () => { await notch.mouse('mouseMoved', 5, 270); await dock.mouse('mouseMoved', 2, 2); };
const open = async (n) => { await notch.mouse('mouseMoved', 480, 3); await sleep(900); await notch.press(`[role=tab][aria-label="${n}"]`); await sleep(900); };
/** Every surface of one desktop, with where each one stands, to be laid over the wallpaper. */
async function scene(name, theme, material) {
  await set({ theme, material: { kind: material } });
  await until(async () => Object.values(await invoke('wallpaper_current'))[0]?.id === theme); await sleep(2600);
  const parts = [];
  for (const n of ['fx', 'desktop', 'dock', 'notch', 'companion']) {
    if (!s[n]) continue;
    await s[n].shot(`${out}/${name}-${n}.png`); parts.push([n, ...(await s[n].js('[screenX,screenY]'))]);
  }
  info[name] = { file: Object.values(await invoke('wallpaper_current'))[0].file, parts };
}
await away(); await sleep(2500);
s = { ...(await surfaces()), desktop, dock, notch, companion }; // The falling petals have a window of their own, which has only now opened.
await scene('hero', 'violet-hour', null);
await scene('neon', 'neon-rain', 'neon'); await scene('crimson', 'crimson-forest', 'champagne'); await scene('snow', 'snowfall', 'clear'); await scene('space', 'deep-space', 'metallic');

await set({ theme: 'violet-hour' });
for (const k of ['frosted', 'clear', 'dark', 'metallic', 'champagne', 'pearl', 'blush', 'aurora', 'neon']) { await set({ material: { kind: k } }); await sleep(800); await desktop.shot(`${out}/m-${k}.png`); }
await set({ material: { kind: null } });

await notch.shot(`${out}/n-rest.png`); await open('Music'); await notch.shot(`${out}/n-music.png`); await away(); await sleep(1200);
await set({ discord: { enabled: true, clientId: '123456789012345678' } }); await mock('/reset'); await sleep(1500); await invoke('discord_do', { action: 'sign-in' });
await notch.mouse('mouseMoved', 480, 3); await until(() => notch.at('[role=tab][aria-label="Call"]')); await away();
await mock(`/do?evt=SPEAKING_START&data=${encodeURIComponent(JSON.stringify({ user_id: '2' }))}`); await open('Call'); await notch.shot(`${out}/n-call.png`); await away();
await set({ notifications: { enabled: true, place: 'notch', seconds: 20 } }); await sleep(1500);
const toast = (...a) => spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'tools/test/toast.ps1', '-App', 'Aura.Test.Mail', '-Name', 'Messages', ...a]);
toast('-Title', 'Mia', '-Body', 'wait, what is that desktop??', '-Tag', 'm1'); await until(() => notch.js(`/that desktop/.test(document.querySelector('.notch').innerText)`)); await sleep(900); await notch.shot(`${out}/n-note.png`);
toast('-Clean'); await invoke('discord_do', { action: 'sign-out' }); await set({ notifications: { enabled: false }, discord: { enabled: false } });

for (const p of ['themes', 'companion']) { await invoke('settings_open', { page: p }); await sleep(2200); const w = (await surfaces()).settings; await w.shot(`${out}/p-${p}.png`, false); await w.js(`window.__TAURI_INTERNALS__.invoke('plugin:window|close')`).catch(() => {}); await sleep(500); }
writeFileSync(`${out}/info.json`, JSON.stringify(info));
for (const [n, p] of Object.entries(s)) if (p.logs.length) console.log(n, p.logs.slice(0, 3));
process.exit(0);
