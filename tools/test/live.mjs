// Drives the running app like a person and checks real outcomes. Usage: node live.mjs <picture dir>
import { surfaces, sleep } from './cdp.mjs';
const out = process.argv[2];
const s = await surfaces();
const { desktop, dock, notch, companion } = s;
let fail = 0;
const ok = (name, good, extra = '') => { if (!good) fail++; console.log(good ? 'ok  ' : 'FAIL', name, extra); };
const invoke = (cmd, args = {}) => desktop.js(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(cmd)}, ${JSON.stringify(args)})`);
const until = async (f, ms = 4000) => { const t = Date.now(); let v; while (Date.now() - t < ms) { v = await f(); if (v) return v; await sleep(80); } return v; };
const button = (text) => `([...document.querySelectorAll('button,[role=button],[role=switch]')].find(b=>(b.getAttribute('aria-label')||b.textContent).trim().startsWith(${JSON.stringify(text)})))`;
const shot = (p, n) => p.shot(`${out}/${n}.png`, n !== 'settings');
const sect = async (name, f) => { try { await f(); } catch (e) { ok(name + ' threw', false, e.message.slice(0, 300)); } };

// Start from a fresh layout every time.
for (const kind of ['task', 'habit', 'widget', 'seeded']) for (const r of await invoke('records_list', { kind })) await invoke('record_delete', { kind, id: r.id });
await invoke('settings_patch', { patch: { weather: { place: null, lat: null, lon: null } } });
await Promise.all([desktop.js('location.reload()'), notch.js('location.reload()')]); await sleep(1500);
await Promise.all([
  sect('dock', async () => {
    const icons = () => dock.js(`[...document.querySelectorAll('[data-icon]')].map(e=>({n:e.getAttribute('aria-label'),w:e.offsetWidth,x:e.getBoundingClientRect().x,img:!!e.querySelector('img,svg')}))`);
    const a = await icons();
    const mid = (await dock.at('[data-icon]'))[1];
    ok('dock icons all drawn', a.every((i) => i.img), a.map((i) => i.n).join('; '));
    await dock.mouse('mouseMoved', a[3].x + 24, mid); await sleep(500);
    const b = await icons();
    ok('magnify grows nearest only', b[3].w > a[3].w * 1.15 && b.at(-1).w === a.at(-1).w, `${a[3].w} to ${b[3].w}`);
    await shot(dock, 'dock-hover');
    await dock.mouse('mouseMoved', 300, 20); await sleep(700);
    ok('magnify settles back', (await icons())[3].w === a[3].w);
    const p = await dock.at('[data-icon]');
    await dock.click(p[0], p[1], 'right'); await sleep(350);
    const menu = await dock.js(`document.querySelector('.menu')?.innerText`);
    ok('dock menu', /Open|New window/.test(menu) && /Remove from dock/.test(menu), menu?.replace(/\n/g, ' | '));
    await shot(dock, 'dock-menu');
    await dock.click(300, 40); await sleep(200);
    ok('menu closes on outside click', !(await dock.js(`!!document.querySelector('.menu')`)));
    // Reorder: drag the first icon one place right, then back.
    const order = async () => (await invoke('settings_get')).dock.items.map((i) => i.title);
    const before = await order();
    const drag = async (from, d) => { await dock.mouse('mouseMoved', from, mid); await dock.mouse('mousePressed', from, mid, { button: 'left', clickCount: 1 }); for (const k of [0.3, 0.6, 1]) await dock.mouse('mouseMoved', from + d * k, mid, { button: 'left', buttons: 1 }); await dock.mouse('mouseReleased', from + d, mid, { button: 'left', clickCount: 1 }); await sleep(300); };
    await drag(p[0], 54); const moved = await order();
    ok('dock reorder', moved[1] === before[0] && moved[0] === before[1], moved.slice(0, 3).join(','));
    await dock.mouse('mouseMoved', 300, 20); await sleep(600);
    await drag(p[0] + 54, -54); ok('dock reorder back', (await order())[0] === before[0]);
    await dock.mouse('mouseMoved', 300, 20);
  }),
  sect('notch', async () => {
    const box = () => notch.js(`(()=>{const r=document.querySelector('.notch').getBoundingClientRect();return [r.width,r.height]})()`);
    const rest = await box();
    await notch.mouse('mouseMoved', 480, 2); await sleep(900);
    const open = await box();
    ok('notch expands', open[0] > rest[0] * 2 && open[1] > 40, `${rest} to ${open}`);
    await shot(notch, 'notch-open');
  }),
  sect('desktop', async () => {
    await desktop.press('input[placeholder="Add a task"]'); await desktop.type('Water the plants'); await desktop.key('Enter', 'Enter', 13);
    ok('task added', await until(() => desktop.js(`document.body.innerText.includes('0') && !!document.querySelector('[role=checkbox][aria-label="Water the plants"]')`)));
    await desktop.press('[role=checkbox][aria-label="Water the plants"]');
    ok('task checked', await until(() => desktop.js(`document.querySelector('[role=checkbox]').getAttribute('aria-checked')==='true'`)));
    await desktop.press(button('Read')); await sleep(250);
    await desktop.press('[aria-label="Read today"]');
    ok('habit logged', await until(() => desktop.js(`document.body.innerText.includes('1 / 1 today')`)));
    await desktop.press('input[placeholder^="Type a city"]'); await desktop.type('Paris'); await desktop.key('Enter', 'Enter', 13);
    await until(() => desktop.at(button('Paris, Île')), 6000); await desktop.press(button('Paris, Île'));
  }),
  sect('companion', async () => {
    const p = await companion.at('[role=button]');
    await companion.click(p[0], p[1]); await sleep(150);
    ok('petting', await companion.js(`document.body.innerText.includes('♥')`));
    await shot(companion, 'pet');
  }),
]);

await sect('focus', async () => {
  await invoke('focus_start', { mode: 'custom', minutes: 0.08, day: new Date().toLocaleDateString('en-CA'), label: '' }).catch((e) => ok('focus_start', false, e.message));
  await sleep(700);
  ok('companion works during focus', await until(() => companion.js(`document.body.innerText.includes("Let's focus")`), 2500));
  await shot(notch, 'notch-focus');
  ok('notch shows session', await notch.js(`!!document.querySelector('[aria-label="End session"]')`));
  ok('companion celebrates', await until(() => companion.js(`document.body.innerText.includes('Nice work')`), 6000));
  await notch.mouse('mouseMoved', 5, 400);
});

await sect('edit', async () => {
  await invoke('desktop_edit', { on: true }); await sleep(700);
  const sel = `[aria-label^="Clock. Drag"]`;
  const p = await desktop.at(sel);
  ok('edit mode on', !!p);
  // Weather waits while the desktop is covered, and edit mode uncovers it.
  const w = await until(() => desktop.js(`(document.body.innerText.match(/-?\\d+°/)||[])[0]`), 9000);
  ok('weather loads', !!w, w);
  await shot(desktop, 'edit');
  const drag = async (x, y, dx, dy) => { await desktop.mouse('mouseMoved', x, y); await desktop.mouse('mousePressed', x, y, { button: 'left', clickCount: 1 }); for (const k of [0.3, 0.7, 1]) await desktop.mouse('mouseMoved', x + dx * k, y + dy * k, { button: 'left', buttons: 1 }); await desktop.mouse('mouseReleased', x + dx, y + dy, { button: 'left', clickCount: 1 }); await sleep(600); };
  await drag(p[0], p[1], 600, 100);
  const q = await desktop.at(sel);
  ok('widget moves', Math.abs(q[0] - p[0] - 600) < 16 && Math.abs(q[1] - p[1] - 100) < 16, `${q}`);
  await shot(desktop, 'edit-options');
  await drag(q[0], q[1], 3000, 3000);
  const e = await desktop.at(sel);
  ok('stays on screen', e[0] + e[2] / 2 <= 1920 && e[1] + e[3] / 2 <= (await desktop.js('screen.availHeight')), `${e}`);
  const m = await desktop.at(`[aria-label^="Music. Drag"]`);
  await drag(e[0], e[1], m[0] - e[0], m[1] - e[1]);
  const over = await desktop.js(`(()=>{const r=[...document.querySelectorAll('[aria-label*="Drag or use"]')].map(e=>e.getBoundingClientRect());let n=0;r.forEach((a,i)=>r.slice(i+1).forEach(b=>{if(a.left<b.right-1&&b.left<a.right-1&&a.top<b.bottom-1&&b.top<a.bottom-1)n++}));return n})()`);
  ok('dropping on another widget does not overlap', over === 0);
  const n = await desktop.js(`document.querySelectorAll('[aria-label*="Drag or use"]').length`);
  await desktop.press(button('Add widget')); await sleep(400); await shot(desktop, 'edit-library');
  await desktop.press(`([...document.querySelectorAll('button')].find(b=>b.innerText.startsWith('Water')))`); await sleep(600);
  ok('widget added', (await desktop.js(`document.querySelectorAll('[aria-label*="Drag or use"]').length`)) === n + 1);
  await desktop.press('[aria-label="Remove Water"]'); await sleep(500);
  await desktop.press(button('Undo remove')); await sleep(500);
  ok('removing can be undone', (await desktop.js(`document.querySelectorAll('[aria-label*="Drag or use"]').length`)) === n + 1);
  await desktop.press('[aria-label="Remove Water"]'); await sleep(500);
  ok('widget removed', (await desktop.js(`document.querySelectorAll('[aria-label*="Drag or use"]').length`)) === n);
  const c = await desktop.at(sel);
  await drag(c[0], c[1], p[0] - c[0], p[1] - c[1]);
  const back = await desktop.at(sel);
  ok('widgets by the bottom edge can be grabbed', Math.hypot(back[0] - p[0], back[1] - p[1]) < 16, `${back}`);
  await desktop.key('Escape', 'Escape', 27); await sleep(400);
  ok('Escape leaves edit mode', !(await desktop.at(sel)));
});
for (const [n, p] of Object.entries(s)) { if (p.logs.length) ok(`${n} console clean`, false, p.logs.slice(0, 4).join(' || ').slice(0, 500)); }
console.log(fail ? `${fail} failed` : 'all passed');
process.exit(0);
