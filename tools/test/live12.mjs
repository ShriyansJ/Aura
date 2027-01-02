// The games launcher, against a made-up Steam library and Epic folder. Nothing is started: clicks are only noted. Usage: node live12.mjs <dir>
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { exec, execSync } from 'node:child_process';
import { surfaces, sleep } from './cdp.mjs';
const [out] = process.argv.slice(2);
const { desktop, notch } = await surfaces();
let fail = 0;
const ok = (n, g, x = '') => { if (!g) fail++; console.log(g ? 'ok  ' : 'FAIL', n, g ? '' : x); };
const invoke = (c, a = {}) => desktop.js(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(c)}, ${JSON.stringify(a)})`);
const set = (patch) => invoke('settings_patch', { patch });
const until = async (f, ms = 6000) => { const t = Date.now(); let v; while (Date.now() - t < ms) { v = await f(); if (v) return v; await sleep(80); } return v; };
const sect = async (n, f) => { try { await f(); } catch (e) { ok(`${n} threw`, false, e.stack.slice(0, 400)); } };
const root = `${process.cwd().replaceAll('\\', '/')}/tools/out`; const steam = `${root}/steam`; const epic = `${root}/epic`;
const clear = async () => { for (const r of await invoke('records_list', { kind: 'game' })) await invoke('record_delete', { kind: 'game', id: r.id }); };
const day = 86400; const now = Math.floor(Date.now() / 1000);
const put = (p, text) => { mkdirSync(p.slice(0, p.lastIndexOf('/')), { recursive: true }); writeFileSync(p, text); };
rmSync(steam, { recursive: true, force: true }); rmSync(epic, { recursive: true, force: true }); mkdirSync(epic, { recursive: true });
const shelf = [['Neon Harbour', 'neon-rain', 0, 754], ['Deep Field', 'deep-space', 1, 3120], ['Sakura Road', 'sakura-dreams', 3, 45], ['Lighthouse Keeper', 'lighthouse', 40, 610], ['Ember', 'ember-silk', 400, 12], ['Snowfall', 'snowfall', null, 0], ['Crimson Forest', 'crimson-forest', null, 0]];
shelf.forEach(([name, pic, ago], i) => {
  const id = 901 + i; put(`${steam}/steamapps/appmanifest_${id}.acf`, `"AppState"\n{\n "name" "${name}"\n "installdir" "g${id}"\n "StateFlags" "4"\n "LastPlayed" "${ago === null ? 0 : now - ago * day}"\n}`);
  mkdirSync(`${steam}/steamapps/common/g${id}`, { recursive: true });
  if (name !== 'Snowfall') { mkdirSync(`${steam}/appcache/librarycache/${id}`, { recursive: true }); copyFileSync(`src-tauri/resources/wallpapers/${pic}.jpg`, `${steam}/appcache/librarycache/${id}/library_600x900.jpg`); }
});
put(`${steam}/steamapps/appmanifest_431960.acf`, '"AppState" { "name" "Wallpaper Engine" "installdir" "we" "StateFlags" "4" }'); mkdirSync(`${steam}/steamapps/common/we`, { recursive: true });
put(`${steam}/userdata/1/config/localconfig.vdf`, `"UserLocalConfigStore" { "Software" { "Valve" { "Steam" { "apps" { ${shelf.map(([, , , m], i) => `"${901 + i}" { "Playtime" "${m}" }`).join(' ')} } } } } }`);
put(`${epic}/a.item`, JSON.stringify({ bIsApplication: true, InstallLocation: `${epic}/game`.replaceAll('/', '\\'), LaunchExecutable: 'charmap.exe', DisplayName: 'Made Up Royale', CatalogNamespace: 'ns', CatalogItemId: 'it', AppName: 'App' }));
mkdirSync(`${epic}/game`); copyFileSync('C:/Windows/System32/charmap.exe', `${epic}/game/charmap.exe`);
const list = () => invoke('games_list'); const game = async (t) => (await list()).find((g) => g.title === t);
const names = (w) => w.js(`[...document.querySelectorAll('button[aria-label^="Play "],button[aria-label^="Go to "]')].map(b=>b.getAttribute('aria-label').replace(/^(Play|Go to) /,''))`);
const held = async () => invoke('held_back');
const kept = await invoke('records_list', { kind: 'widget' }); for (const r of kept) await invoke('record_delete', { kind: 'widget', id: r.id });
const monitor = (await invoke('monitors_list'))[0].key;
const widget = (w, h, config = {}) => invoke('record_put', { kind: 'widget', id: 't-games', data: { kind: 'games', monitor, x: 500, y: 200, w, h, rw: 1920, rh: 1032, config } });
const winver = () => execSync('tasklist /FI "IMAGENAME eq winver.exe" /FO CSV /NH').toString().match(/"winver.exe","(\d+)"/g)?.map((m) => m.match(/(\d+)"$/)[1]) ?? [];
const others = winver();
await clear();

await sect('list', async () => {
  // A list read moments ago is used again for 20 seconds.
  ok('games are found', await until(() => game('Neon Harbour'), 25000), JSON.stringify(await list()).slice(0, 300));
  const all = await list(); const mine = all.filter((g) => shelf.some((s) => s[0] === g.title) || g.from === 'Epic');
  ok('the last one played comes first', mine.map((g) => g.title).slice(0, 5).join() === 'Neon Harbour,Deep Field,Sakura Road,Lighthouse Keeper,Ember', mine.map((g) => g.title).join());
  ok('Epic is read too', (await game('Made Up Royale'))?.from === 'Epic');
  ok('programs from Steam are left out', (await game('Wallpaper Engine'))?.hidden === true && !(await game('Snowfall')).hidden);
  ok('hours are right', (await game('Neon Harbour')).minutes === 754 && !(await game('Neon Harbour')).counted);
});

await sect('widget', async () => {
  await widget(430, 420); ok('the widget shows them', await until(async () => (await names(desktop)).includes('Neon Harbour')), (await names(desktop)).join());
  ok('not what is left out', !(await names(desktop)).includes('Wallpaper Engine'));
  ok('covers are shown', await until(() => desktop.js(`[...document.querySelectorAll('button[aria-label^="Play "] img')].filter(i=>i.complete&&i.naturalWidth===300).length>=6`)));
  ok('covers are upright', await desktop.js(`(()=>{const r=document.querySelector('button[aria-label="Play Ember"]').getBoundingClientRect();return Math.abs(r.height/r.width-1.5)<.02})()`));
  ok('rows do not overlap', await desktop.js(`(()=>{const r=[...document.querySelectorAll('button[aria-label^="Play "]')].map(b=>b.getBoundingClientRect());return r.every((a,i)=>r.every((b,j)=>i>=j||a.right<=b.left+1||b.right<=a.left+1||a.bottom<=b.top||b.bottom<=a.top))})()`)); await sleep(600); await desktop.shot(`${out}/games-grid.png`);
  const places = (await names(desktop)).join(); await held(); await desktop.press('[aria-label="Play Ember"]'); ok('a click starts it through Steam', await until(async () => (await held()).includes('play steam://rungameid/905')));
  ok('and says so', await desktop.js(`/Starting/.test(document.querySelector('[aria-label="Play Ember"]')?.innerText??'')`));
  await desktop.press('[aria-label="Play Ember"]'); await sleep(400); { const h = await held(); ok('a second click does not start it twice', !h.some((h) => h.startsWith('play')), h.join()); ok('it stays where it was clicked for a moment', (await names(desktop)).join() === places, (await names(desktop)).join()); }
  ok('it is now the last one played', await until(async () => (await names(desktop)).filter((n) => shelf.some((s) => s[0] === n))[0] === 'Ember'), (await names(desktop)).join());
  await widget(430, 420, { style: 'list' }); ok('as a list it says when and how long', await until(() => desktop.js(`/Played yesterday, 52 h/.test(document.body.innerText)&&/Played 3 days ago, 45 min/.test(document.body.innerText)`)), await desktop.js('document.body.innerText.slice(0,500)')); await sleep(300); await desktop.shot(`${out}/games-list.png`);
  await widget(430, 150); await desktop.mouse('mouseMoved', 20, 900); await until(() => desktop.js(`!/Played/.test(document.body.innerText)`)); await sleep(400);
  ok('a low one is a single row', await desktop.js(`new Set([...document.querySelectorAll('button[aria-label^="Play "]')].map(b=>Math.round(b.getBoundingClientRect().top))).size===1`)); await desktop.shot(`${out}/games-row.png`);
});

await sect('running', async () => {
  await invoke('game_add', { target: 'C:\\Windows\\System32\\winver.exe', title: 'Test Runner' }); let g = await until(async () => (await list()).find((x) => x.added)); ok('a program can be added', !!g, JSON.stringify(await list()).slice(-400));
  ok('adding a made-up file is refused', await invoke('game_add', { target: 'C:\\nope.exe', title: '' }).then(() => false, () => true));
  await widget(430, 420); exec('powershell -NoProfile -ExecutionPolicy Bypass -File tools/test/hidden.ps1 -Command winver.exe'); const at = await until(() => winver().find((p) => !others.includes(p)), 8000); ok('a test program opens unseen', !!at);
  ok('it is seen running', await until(async () => (await list()).find((x) => x.added)?.running, 8000)); ok('and comes first, as playing', await until(async () => /^Go to/.test(await desktop.js(`document.querySelector('button[aria-label^="Play "],button[aria-label^="Go to "]')?.getAttribute('aria-label')??''`))));
  await sleep(300); await desktop.shot(`${out}/games-playing.png`); await held(); await invoke('game_play', { id: g.id }); ok('a click goes to it', !(await held()).some((h) => h.startsWith('play')));
  execSync(`taskkill /PID ${at} /F`); ok('and it ends when it closes', await until(async () => !(await list()).find((x) => x.added).running, 8000)); ok('with the time noted', (await list()).find((x) => x.added).last > now - 5);
});

await sect('notch', async () => {
  const mid = await notch.js('innerWidth/2'); await notch.mouse('mouseMoved', mid, 3); await sleep(900);
  await notch.press('[role=tab][aria-label="Games"]'); ok('a tab shows them', await until(async () => (await names(notch)).includes('Deep Field')));
  await sleep(900); await notch.shot(`${out}/games-notch.png`);
  const box = await notch.js(`(()=>{const n=document.querySelector('.notch').getBoundingClientRect(),t=[...document.querySelectorAll('[role=tab]')].map(e=>e.getBoundingClientRect()),p=document.querySelector('[aria-label="Play Deep Field"]').getBoundingClientRect();return {tabs:t.every(r=>r.left>=n.left&&r.right<=n.right),poster:p.top>n.top&&p.bottom<=n.bottom+1,h:p.height}})()`); ok('everything fits', box.tabs && box.poster && box.h > 80, JSON.stringify(box));
  await held(); await notch.press('[aria-label="Play Deep Field"]'); ok('and starts one', await until(async () => (await held()).includes('play steam://rungameid/902')));
  await set({ notch: { showGames: false } }); ok('the tab can be turned off', await until(() => notch.js(`!document.querySelector('[role=tab][aria-label="Games"]')`))); await set({ notch: { showGames: true } });
  await notch.mouse('mouseMoved', 5, 400);
});

await sect('settings', async () => {
  await invoke('settings_open', { page: 'games' }); const win = await until(async () => { const w = (await surfaces()).settings; return w && (await w.js(`!!document.querySelector('[data-game]')`)) ? w : null; });
  const row = (t) => `document.querySelector('[data-game="${t}"]')`; await sleep(700); await win.shot(`${out}/games-settings.png`, false);
  await win.press('[aria-label="Hide Snowfall"]'); ok('one can be hidden', await until(async () => (await game('Snowfall')).hidden)); ok('and is gone from the widget', await until(async () => !(await names(desktop)).includes('Snowfall')));
  await win.press('[aria-label="Show Snowfall"]'); ok('and shown again', await until(async () => !(await game('Snowfall')).hidden));
  await win.press('[aria-label="Keep Sakura Road first"]'); ok('a favourite goes first', await until(async () => (await list()).filter((g) => !g.running)[0].title === 'Sakura Road'));
  // The rows are still changing places.
  const place = () => win.js(`document.querySelector('[aria-label="Remove Test Runner"]')?.getBoundingClientRect().y`); let was; await until(async () => { const y = await place(); const same = y !== undefined && y === was; was = y; await sleep(150); return same; });
  await win.press('[aria-label="Remove Test Runner"]').catch(() => win.js(`document.querySelector('[aria-label^="Remove "]').click()`)); ok('an added one can be removed', await until(async () => !(await list()).some((g) => g.added)));
  await held(); await win.js(`[...${row('Lighthouse Keeper')}.querySelectorAll('button')].at(-1).click()`); ok('Play works here too', await until(async () => (await held()).includes('play steam://rungameid/904')));
  await win.js(`(()=>{const i=document.querySelector('[role=search] input');i.focus()})()`); await win.type('deep field'); ok('search finds a game', await until(() => win.js(`/Deep Field/.test(document.querySelector('[role=search]').innerText)||[...document.querySelectorAll('[role=option]')].some(e=>/Deep Field/.test(e.innerText))`))); await sleep(400); await win.shot(`${out}/games-find.png`, false);
  await win.key('Enter', 'Enter', 13); ok('and Enter plays it', await until(async () => (await held()).includes('play steam://rungameid/902')));
  if (win.logs.length) ok('settings console clean', false, win.logs[0].slice(0, 300)); await win.js(`document.querySelector('[aria-label="Close"]').click()`).catch(() => {});
});
if (desktop.logs.length || notch.logs.length) ok('console clean', false, [...desktop.logs, ...notch.logs][0].slice(0, 300));
await invoke('record_delete', { kind: 'widget', id: 't-games' }); for (const { id, ...data } of kept) await invoke('record_put', { kind: 'widget', id, data });
await clear(); rmSync(steam, { recursive: true, force: true }); rmSync(epic, { recursive: true, force: true });
console.log(fail ? `${fail} failed` : 'all passed'); process.exit(0);
