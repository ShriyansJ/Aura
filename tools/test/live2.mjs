// Dock edges and auto-hide, wallpapers, companion, import and export, settings that change live.
import { surfaces, sleep } from './cdp.mjs';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
const out = process.argv[2];
let s = await surfaces();
let fail = 0;
const ok = (n, g, x = '') => { if (!g) fail++; console.log(g ? 'ok  ' : 'FAIL', n, x); };
const invoke = (c, a = {}) => s.desktop.js(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(c)}, ${JSON.stringify(a)})`);
const set = (patch, ms = 700) => invoke('settings_patch', { patch }).then(() => sleep(ms));
const sect = async (n, f) => { try { await f(); } catch (e) { ok(n + ' threw', false, e.message.slice(0, 300)); } };
const again = async () => { for (const p of Object.values(s)) p.close(); s = await surfaces(); };
const style = (p, sel, k) => p.js(`getComputedStyle(document.querySelector(${JSON.stringify(sel)}))[${JSON.stringify(k)}]`);

// The wallpaper checks change the real one, so they only run when asked for with AURA_VISIBLE=1.
await sect('dock edges', async () => {
  for (const edge of ['left', 'right', 'top', 'bottom']) {
    await set({ dock: { edge } }, 1300); await again(); const floor = await s.dock.js('screen.availHeight');
    const r = await s.dock.js(`(()=>{const r=document.querySelector('.glass').getBoundingClientRect();return [r.x+screenX,r.y+screenY,r.width,r.height,innerWidth,innerHeight].map(Math.round)})()`);
    const good = { left: r[0] < 40 && r[3] > r[2], right: r[0] + r[2] > 1880 && r[3] > r[2], top: r[1] < 40 && r[2] > r[3], bottom: r[1] + r[3] > 1000 && r[1] + r[3] <= floor && r[2] > r[3] }[edge];
    ok(`dock on ${edge}`, good, `${r}`);
    if (edge === 'left') { await s.dock.mouse('mouseMoved', 30, r[5] / 2); await sleep(500); await s.dock.shot(`${out}/dock-left.png`); await s.dock.mouse('mouseMoved', r[4] - 2, 2); }
  }
  await set({ dock: { autoHide: true } }, 1700);
  ok('dock auto-hides', (await style(s.dock, '.glass', 'opacity')) === '0');
  await s.dock.mouse('mouseMoved', 960, await s.dock.js('innerHeight - 3')); await sleep(800);
  ok('dock returns at the edge', (await style(s.dock, '.glass', 'opacity')) === '1');
  await s.dock.js(`document.querySelector('.glass').parentElement.dispatchEvent(new PointerEvent('pointerout',{bubbles:true,relatedTarget:document.documentElement}))`); await sleep(1700);
  ok('dock hides again', (await style(s.dock, '.glass', 'opacity')) === '0');
  await set({ dock: { autoHide: false } }, 800);
  ok('dock stays when auto-hide is off', (await style(s.dock, '.glass', 'opacity')) === '1');
});
if (process.env.AURA_VISIBLE) await sect('wallpaper', async () => {
  const file = async () => Object.values(await invoke('wallpaper_current'))[0];
  const a = await file();
  await set({ wallpaper: { id: 'crimson-forest' } }, 1500); const b = await file();
  ok('wallpaper applies', b.id === 'crimson-forest' && b.file !== a.file && existsSync(b.file));
  await set({ wallpaper: { fit: 'contain' } }, 1500); const c = await file();
  ok('fit changes the picture', c.file !== b.file || (console.log('   ', JSON.stringify(c)), false));
  await invoke('wallpaper_favourite', { id: 'crimson-forest', on: true });
  ok('favourite saved', (await invoke('wallpaper_library')).find((w) => w.id === 'crimson-forest')?.favourite);
  await invoke('wallpaper_favourite', { id: 'crimson-forest', on: false });
  const ids = await invoke('wallpaper_import', { paths: [`${out}/../b/edit.png`] });
  await set({ wallpaper: { id: ids[0], fit: 'fill' } }, 1800);
  ok('imported picture applies', (await file()).id === ids[0]);
  await set({ wallpaper: { id: null } }, 1200); await invoke('wallpaper_remove', { id: ids[0] });
  ok('imported copy removed, original kept', existsSync(`${out}/../b/edit.png`) && !(await invoke('wallpaper_library')).some((w) => w.id === ids[0]));
  ok('theme wallpaper returns', (await file()).id === a.id);
});
await sect('look', async () => {
  const v = () => s.desktop.js(`['--g-blur','--accent','--g-opacity'].map(k=>document.documentElement.style.getPropertyValue(k)).join()`);
  const a = await v();
  await set({ material: { blur: 3, opacity: 0.9 } }, 250); const b = await v();
  ok('material changes at once', a !== b && b.includes('3px'), b);
  await invoke('settings_reset', { module: 'material' }); await sleep(250);
  ok('material reset', (await v()) === a);
});
await sect('companion', async () => {
  const spot = () => s.companion.js(`window.__TAURI_INTERNALS__.invoke('companion_spot')`);
  const key = (await invoke('monitors_list'))[0].key; await set({ monitors: { [key]: { companion: null } }, companion: { wander: false, pos: null } }, 1500);
  const a = await spot();
  const p = await s.companion.at('[role=button]');
  // The pointer is measured against the screen, so a drag is a move in screen units.
  await s.companion.js(`(()=>{const e=document.querySelector('[role=button]');const o=(t,x,y)=>e.dispatchEvent(new PointerEvent(t,{bubbles:true,button:0,pointerId:1,screenX:x,screenY:y}));e.setPointerCapture=()=>{};o('pointerdown',500,500);for(let i=1;i<=10;i++)o('pointermove',500+i*30,500-i*20);window.__up=()=>o('pointerup',800,300)})()`);
  await sleep(300);
  const b = await spot();
  ok('companion can be dragged', Math.abs(b.x - a.x - 300) < 30 && Math.abs(b.y - a.y + 200) < 30, `${a.x},${a.y} to ${b.x},${b.y}`);
  await s.companion.js('__up()'); await sleep(1500); const low = await spot(); ok('and drops straight down when let go', Math.abs(low.x - b.x) < 4 && low.y >= a.y - 3, `${b.x},${b.y} to ${low.x},${low.y}`);
  ok('its place is saved', !!Object.values((await invoke('settings_get')).monitors)[0]?.companion?.pos);
  await set({ companion: { character: 'fox' } }, 500); await s.companion.shot(`${out}/fox.png`);
  const c = await spot(); await set({ companion: { followCursor: true } }, 3000); const d = await spot();
  ok('companion follows the pointer', Math.abs(d.x - c.x) > 40 || Math.abs(d.cx - d.x - 130) < 200, `${c.x},${c.y} to ${d.x},${d.y}, pointer ${d.cx},${d.cy}`);
  await set({ companion: { followCursor: false, character: null, wander: true }, monitors: { [key]: { companion: null } } }, 800);
});
await sect('config', async () => {
  const path = `${out}/export.json`;
  await set({ theme: 'snowfall' }, 300); await invoke('config_export', { path });
  const j = readFileSync(path, 'utf8');
  ok('export leaves private data out', !/Water the plants|"habit"|"task"/.test(j), `${j.length} bytes`);
  await set({ theme: 'violet-hour' }, 300); await invoke('config_import', { path }); await sleep(900);
  ok('import brings the theme back', (await invoke('settings_get')).theme === 'snowfall');
  writeFileSync(`${out}/bad.json`, '{"aura":1,"settings":{"dock":{"iconSize":"huge","items":[{"id":"x","kind":"app","title":"x","target":"calc.exe"}]}}}');
  const before = (await invoke('settings_get')).dock;
  await invoke('config_import', { path: `${out}/bad.json` }).catch(() => {}); await sleep(300);
  const after = (await invoke('settings_get')).dock;
  ok('a tampered file cannot add programs or break values', typeof after.iconSize === 'number' && !after.items.some((i) => i.target === 'calc.exe') && after.items.length === before.items.length);
  await set({ theme: 'violet-hour' }, 1000);
});
await sect('notch styles', async () => {
  await set({ notch: { idle: 'capsule' } }, 800); await s.notch.shot(`${out}/capsule.png`);
  ok('capsule shows the time', /\d\d:\d\d/.test(await s.notch.js('document.body.innerText')));
  await set({ notch: { idle: 'line' } }, 400);
});
for (const [n, p] of Object.entries(s)) if (p.logs.length) ok(`${n} console clean`, false, p.logs.slice(0, 3).join(' || ').slice(0, 400));
console.log(fail ? `${fail} failed` : 'all passed');
process.exit(0);
