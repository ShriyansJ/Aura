// The remaining widgets, launching from the dock, reduced motion, notes in exports. Meant for the hidden desktop.
import { surfaces, sleep } from './cdp.mjs';
import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const out = process.argv[2];
const s = await surfaces();
const { desktop, dock } = s;
let fail = 0;
const ok = (n, g, x = '') => { if (!g) fail++; console.log(g ? 'ok  ' : 'FAIL', n, x); };
const invoke = (c, a = {}) => desktop.js(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(c)}, ${JSON.stringify(a)})`);
const sect = async (n, f) => { try { await f(); } catch (e) { ok(n + ' threw', false, e.message.slice(0, 300)); } };
const text = () => desktop.js('document.body.innerText');
const until = async (f, ms = 3000) => { const t = Date.now(); let v; while (Date.now() - t < ms) { v = await f(); if (v) return v; await sleep(80); } return v; };

const kept = await invoke('records_list', { kind: 'widget' });
for (const r of kept) await invoke('record_delete', { kind: 'widget', id: r.id });
for (const k of ['plan', 'planner']) for (const r of await invoke('records_list', { kind: k })) await invoke('record_delete', { kind: k, id: r.id });
const monitor = (await invoke('monitors_list'))[0].key;
const put = (kind, x, y, w, h, config = {}) => invoke('record_put', { kind: 'widget', id: `t-${kind}`, data: { kind, monitor, x, y, w, h, rw: 1920, rh: 1032, config } });
await put('planner', 24, 24, 330, 290); await put('water', 24, 330, 210, 230); await put('countdown', 24, 580, 210, 118, { title: 'Trip', date: '2027-01-11' });
await put('calendar', 400, 24, 260, 270); await put('notes', 400, 330, 250, 200); await put('system', 700, 24, 250, 140); await put('battery', 700, 200, 170, 96);
await sleep(900);
await sect('water', async () => {
  const n = async () => Number((await text()).match(/(\d+) \/ 8/)?.[1]);
  const a = await n();
  await desktop.press(`([...document.querySelectorAll('button')].find(b=>/glass/i.test(b.getAttribute('aria-label')||b.textContent)&&!/Remove/.test(b.getAttribute('aria-label')||'')))`);
  ok('water counts up', await until(async () => (await n()) === a + 1), `${a} to ${await n()}`);
  await desktop.press('[aria-label="Remove a glass"]'); ok('water counts down', await until(async () => (await n()) === a));
});
await sect('planner', async () => {
  await desktop.press('[aria-label="Plan something today"]'); await sleep(250); await desktop.type('Dentist at four'); await desktop.key('Enter', 'Enter', 13);
  ok('plan added', await until(async () => (await text()).includes('Dentist at four') || desktop.js(`[...document.querySelectorAll('input')].some(i=>i.value==='Dentist at four')`)));
});
await sect('notes', async () => {
  await desktop.press('textarea[placeholder="Write something"],[aria-label="Note"]'); await desktop.type('Private thought'); await desktop.js('document.activeElement.blur()');
  ok('note saved', await until(async () => (await invoke('records_list', { kind: 'widget' })).some((w) => w.config.text === 'Private thought')));
  await invoke('config_export', { path: `${out}/notes.json` });
  ok('note stays out of exports', !readFileSync(`${out}/notes.json`, 'utf8').includes('Private thought'));
  await invoke('config_import', { path: `${out}/notes.json` });
  ok('note survives an import', (await invoke('records_list', { kind: 'widget' })).some((w) => w.config.text === 'Private thought'));
});
await sect('others', async () => {
  const t = await text();
  ok('countdown is right', t.includes('Trip') && new RegExp(`\\b${Math.round((new Date('2027-01-11') - new Date(new Date().toLocaleDateString('en-CA'))) / 864e5)}\\b`).test(t));
  const st = await invoke('system_stats');
  ok('system figures are plausible', st.mem_total > 3e10 && st.mem_used < st.mem_total && st.cpu >= 0 && st.cpu <= 100, JSON.stringify(st));
  ok('no battery is said plainly', /no battery/i.test(t), t.match(/.*batter.*/i)?.[0]);
  const month = () => desktop.js(`document.querySelector('[aria-label="Next month"]').closest('.glass').innerText.slice(0,20)`);
  const a = await month(); await desktop.press('[aria-label="Next month"]'); await sleep(250); ok('calendar turns', (await month()) !== a);
});
await desktop.shot(`${out}/others.png`);
await sect('launch', async () => {
  const held = () => invoke('held_back');
  const pinned = async () => (await invoke('settings_get')).dock.items;
  const kept0 = await pinned();
  // A made-up Steam game: pinned by its file, it has to start through Steam.
  mkdirSync('tools/out/games/steamapps/common/test_game', { recursive: true });
  writeFileSync('tools/out/games/steamapps/appmanifest_77.acf', '"AppState"\n{\n\t"name"\t\t"Test Game"\n\t"installdir"\t\t"test_game"\n}');
  writeFileSync('tools/out/games/steamapps/common/test_game/game64.exe', ''); writeFileSync('tools/out/games/Shortcut Game.url', '[InternetShortcut]\r\nURL=steam://rungameid/78\r\n');
  const steamIs = async (name, target, want) => {
    await invoke('dock_pin', { target, title: '' }); await sleep(500);
    const i = (await pinned()).find((i) => i.target === want); ok(`${name} is pinned as the game`, i?.title === name && !!i.icon, i);
    if (!i) return; await held(); await dock.press(`[data-icon="${i.id}"]`); ok(`${name} starts through Steam`, await until(async () => (await held()).includes(`launch path ${want}`)));
  };
  await steamIs('Test Game', resolve('tools/out/games/steamapps/common/test_game/game64.exe'), 'steam://rungameid/77');
  await steamIs('Shortcut Game', resolve('tools/out/games/Shortcut Game.url'), 'steam://rungameid/78');
  await invoke('dock_pin', { target: 'shell:AppsFolder\\steam://rungameid/79', title: 'Listed Game' }); ok('one from the app list keeps its name', (await pinned()).some((i) => i.target === 'steam://rungameid/79' && i.title === 'Listed Game'));
  await invoke('dock_pin', { target: 'C:\\Windows\\System32\\charmap.exe', title: '' }); ok('a program goes by its Start menu name', (await pinned()).some((i) => i.title === 'Character Map' && /Character Map\.lnk$/.test(i.target)), (await pinned()).map((i) => i.title).join());
  await invoke('settings_patch', { patch: { dock: { items: kept0 } } }); await sleep(300);
  const pids = () => execSync('tasklist /FI "IMAGENAME eq winver.exe" /FO CSV /NH').toString().match(/"winver.exe","(\d+)"/g) ?? [];
  const before = pids();
  await invoke('dock_pin', { target: 'C:\\Windows\\System32\\winver.exe', title: '' }); await sleep(600);
  const items = (await invoke('settings_get')).dock.items;
  const it = items.find((i) => /winver/i.test(i.target));
  ok('program can be pinned', !!it, it?.title);
  await dock.press(`[data-icon="${it.id}"]`);
  const mine = await until(async () => { const p = pids().filter((x) => !before.includes(x)); return p.length && p; }, 5000);
  ok('dock launches it', !!mine);
  for (const p of mine || []) execSync(`taskkill /F /PID ${p.match(/"(\d+)"$/)[1]}`);
  await invoke('settings_patch', { patch: { dock: { items: items.filter((i) => i.id !== it.id) } } });
});
await sect('motion', async () => {
  await invoke('settings_patch', { patch: { general: { reducedMotion: true } } }); await sleep(1500);
  ok('reduced motion', (await desktop.js(`document.documentElement.dataset.still`)) === 'true');
  const names = (await (await fetch(`http://127.0.0.1:${process.env.AURA_DEBUG_PORT ?? 9333}/json`)).json()).length;
  ok('falling effects stop', names === Object.keys(s).length - 1, `${names} pages`);
  await invoke('settings_patch', { patch: { general: { reducedMotion: false } } });
});
await invoke('record_delete', { kind: 'widget', id: 't-notes' });
for (const r of await invoke('records_list', { kind: 'widget' })) await invoke('record_delete', { kind: 'widget', id: r.id });
for (const { id, ...data } of kept) await invoke('record_put', { kind: 'widget', id, data });
for (const [n, p] of Object.entries(s)) if (p.logs.length) ok(`${n} console clean`, false, p.logs.slice(0, 3).join(' || ').slice(0, 400));
console.log(fail ? `${fail} failed` : 'all passed');
process.exit(0);
