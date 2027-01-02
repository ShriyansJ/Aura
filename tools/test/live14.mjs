// Glass over a live wallpaper: its colours follow the picture, and the picture shows through. A made-up Steam folder and
// tools/out/backdrop.jpg stand in for Wallpaper Engine. Usage: node live14.mjs <dir>
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { surfaces, sleep } from './cdp.mjs';
const [out] = process.argv.slice(2);
const s = await surfaces(); const { desktop, dock } = s;
let fail = 0;
const ok = (n, g, x = '') => { if (!g) fail++; console.log(g ? 'ok  ' : 'FAIL', n, g ? '' : x); };
const invoke = (c, a = {}) => desktop.js(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(c)}, ${JSON.stringify(a)})`);
const set = (patch) => invoke('settings_patch', { patch });
const until = async (f, ms = 9000) => { const t = Date.now(); let v; while (Date.now() - t < ms) { v = await f(); if (v) return v; await sleep(80); } return v; };
const root = `${process.cwd().replaceAll('\\', '/')}/tools/out/steam`; const we = `${root}/steamapps/common/wallpaper_engine`; const shop = `${root}/steamapps/workshop/content/431960`; const stand = 'tools/out/backdrop.jpg';
const pics = 'src-tauri/resources/wallpapers';
rmSync(root, { recursive: true, force: true }); mkdirSync(we, { recursive: true }); writeFileSync(`${we}/wallpaper64.exe`, '');
const papers = [['Pale', 'tools/test/pale.jpg'], ['Crimson', `${pics}/crimson-forest.jpg`], ['Space', `${pics}/deep-space.jpg`], ['Peach', `${pics}/peach-mist.jpg`]];
papers.forEach(([title, pic], i) => { mkdirSync(`${shop}/${i}`, { recursive: true }); copyFileSync(pic, `${shop}/${i}/preview.jpg`); writeFileSync(`${shop}/${i}/project.json`, JSON.stringify({ title, preview: 'preview.jpg', type: 'scene', file: 'scene.pkg' })); writeFileSync(`${shop}/${i}/scene.pkg`, ''); });
/** What Wallpaper Engine does when its user picks another one: its file changes, and so does the desktop. */
const choose = (i) => { copyFileSync(papers[i][1], stand); writeFileSync(`${we}/config.json`, JSON.stringify({ [process.env.USERNAME]: { general: { wallpaperconfig: { layout: 0, selectedwallpapers: { Monitor0: { file: `${shop}/${i}/scene.pkg` } } } } } })); };
const glass = async () => Object.values(await invoke('wallpaper_current'))[0];
const css = (w) => w.js(`(()=>{const c=getComputedStyle(document.documentElement);return Object.fromEntries(['--tint','--accent','--f-cover','--g-hold'].map(k=>[k,c.getPropertyValue(k).trim()]))})()`);
let last = ''; const shown = (i) => until(async () => { const g = await glass(); return /live-/.test(g?.file ?? '') && g.file !== last && (last = g.file) && (await invoke('settings_get')).wallpaper.external?.title === papers[i][0] && g; }, 14000);
const spread = (t) => { const v = t.split(/[ ,]+/).map(Number); return Math.max(...v) - Math.min(...v); };
const keep = await invoke('settings_get');
try {
  choose(0); await set({ theme: 'snowfall', material: { kind: 'frosted' }, appearance: { follow: true, chosenFor: null }, dock: { enabled: true, panel: true, autoHide: false }, wallpaper: { engine: 'wallpaper-engine' } });
  const pale = await shown(0); ok('the glass is made from what is on the desktop, not the preview', !!pale, JSON.stringify(await glass())); await sleep(900);
  const grey = await css(desktop); ok('a grey picture gives grey glass', spread(grey['--tint']) < 12, JSON.stringify(grey));
  await invoke('settings_open', { page: 'themes' }); const win = await until(async () => (await surfaces()).settings); await sleep(1200);
  const row = () => win.js(`(()=>{const b=[...document.querySelectorAll('button,[role=radio]')].filter(b=>/^From (my wallpaper|the look)$/.test(b.innerText.trim()));return b.map(x=>[x.innerText.trim(),x.getAttribute('aria-checked')??x.getAttribute('aria-pressed')??x.getAttribute('aria-selected')])})()`);
  ok('settings offer both kinds of colour', (await row()).length === 2, JSON.stringify(await row()));
  ok('settings and dock wear the same colours', (await css(win))['--tint'] === grey['--tint'] && (await css(dock))['--tint'] === grey['--tint']);
  ok('windows let at least half of the picture through', +(await css(win))['--f-cover'] <= 0.5, JSON.stringify(await css(win)));
  const look = async (n) => { await desktop.shot(`${out}/glass-${n}-desk.png`); await dock.shot(`${out}/glass-${n}-dock.png`); await win.shot(`${out}/glass-${n}-set.png`); };
  // Some widgets to look at, put away again afterwards.
  const put = (on) => win.js(`[...document.querySelectorAll('button')].filter(b=>['Clock','Music','Today','Board'].includes(b.innerText.trim())&&(b.ariaPressed==='true'||b.ariaChecked==='true')!==${on}).map(b=>(b.click(),b.innerText.trim())).join()`);
  const had = await put(true); await sleep(900);
  await look('pale');
  for (const i of [1, 2, 3]) {
    const was = await css(desktop); const t = Date.now(); choose(i);
    ok(`${papers[i][0]}: the glass changes by itself`, !!(await until(async () => (await css(desktop))['--tint'] !== was['--tint'])), JSON.stringify(await css(desktop))); console.log(`     after ${((Date.now() - t) / 1000).toFixed(1)}s`, JSON.stringify(await css(desktop)));
    ok(`${papers[i][0]}: and is made from the real picture`, !!(await shown(i))); console.log(`     sharp after ${((Date.now() - t) / 1000).toFixed(1)}s`);
    ok(`${papers[i][0]}: so do dock and settings`, !!(await until(async () => { const a = (await css(desktop))['--tint']; return (await css(dock))['--tint'] === a && (await css(win))['--tint'] === a; }))); await sleep(700); await look(papers[i][0].toLowerCase());
  }
  // A look picked by hand stays until the wallpaper changes.
  const peach = (await css(desktop))['--tint']; await win.js(`[...document.querySelectorAll('button')].find(b=>/Snowfall/.test(b.innerText)).click()`);
  ok('a look chosen by hand counts', !!(await until(async () => (await css(desktop))['--tint'] !== peach))); const own = (await css(desktop))['--tint']; await sleep(4500); ok('and stays', (await css(desktop))['--tint'] === own);
  choose(1); ok('until the wallpaper changes', !!(await shown(1)) && !!(await until(async () => (await css(desktop))['--tint'] !== own)));
  await win.js(`[...document.querySelectorAll('button,[role=radio]')].find(b=>b.innerText.trim()==='From the look').click()`); ok('it can be turned off', !!(await until(async () => (await css(desktop))['--tint'] === own)));
  choose(2); await shown(2); await sleep(600); ok('and then no wallpaper changes it', (await css(desktop))['--tint'] === own, JSON.stringify(await css(desktop)));
  await win.js(`[...document.querySelectorAll('button,[role=radio]')].find(b=>b.innerText.trim()==='From my wallpaper').click()`); ok('and on again', !!(await until(async () => (await css(desktop))['--tint'] !== own)));
  await set({ wallpaper: { engine: 'aura' } }); ok("with AURA's own wallpaper the look decides", !!(await until(async () => (await css(desktop))['--tint'] === own))); ok('and the choice is not offered', !!(await until(async () => (await row()).length === 0)));
  if (had) { await put(false); await sleep(500); }
  for (const w of [win, desktop, dock]) if (w.logs.length) ok('console clean', false, w.logs[0].slice(0, 300));
  await win.js(`document.querySelector('[aria-label="Close"]').click()`).catch(() => {});
} catch (e) { ok('threw', false, e.stack.slice(0, 400)); }
await set({ theme: keep.theme, material: { kind: keep.material.kind }, appearance: { ...keep.appearance, chosenFor: null }, dock: { enabled: keep.dock.enabled, panel: keep.dock.panel, autoHide: keep.dock.autoHide }, wallpaper: { engine: keep.wallpaper.engine, external: null } });
rmSync(root, { recursive: true, force: true }); rmSync(stand, { force: true });
console.log(fail ? `${fail} failed` : 'all passed'); process.exit(0);
