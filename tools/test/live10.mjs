// Updates, the Spotify account and video wallpapers, against stand-ins. Usage: node live10.mjs <dir> [updates|spotify|video]
import { existsSync, readdirSync } from 'node:fs';
import { surfaces, sleep } from './cdp.mjs';
const [out, only] = process.argv.slice(2);
const s = await surfaces(); const { desktop, dock } = s;
let fail = 0;
const ok = (n, g, x = '') => { if (!g) fail++; console.log(g ? 'ok  ' : 'FAIL', n, g ? '' : x); };
const invoke = (c, a = {}) => desktop.js(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(c)}, ${JSON.stringify(a)})`);
const refused = (c, a) => invoke(c, a).then(() => '', (e) => e.message);
const set = (patch) => invoke('settings_patch', { patch });
const until = async (f, ms = 6000) => { const t = Date.now(); let v; while (Date.now() - t < ms) { v = await f(); if (v) return v; await sleep(80); } return v; };
const ctl = (c = {}) => fetch(`http://127.0.0.1:9397/ctl?${encodeURIComponent(JSON.stringify(c))}`).then((r) => r.json());
const button = (p, name) => p.js(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.innerText.trim()===${JSON.stringify(name)}&&!b.disabled);b?.click();return !!b})()`);
const text = (p) => p.js('document.body.innerText');
const page = async (id) => { await invoke('settings_open', { page: id }); const w = await until(async () => (await surfaces()).settings); await sleep(500); return w; };
const part = async (name, f) => { if (only && only !== name) return; console.log(`- ${name}`); try { await f(); } catch (e) { ok(`${name} threw`, false, e.message.slice(0, 300)); } };
const was = await invoke('settings_get');
await ctl({ reset: 1 }); await invoke('held_back');

await part('updates', async () => {
  const now = () => invoke('updates_now'); const check = async () => { await invoke('updates_do', { action: 'check' }); return until(async () => { const v = await now(); return !['idle', 'checking'].includes(v.status) && v; }); };
  const mine = (await invoke('app_info')).version;
  await ctl({ release: mine }); ok('the same version is the newest', (await check()).status === 'current', JSON.stringify(await now()));
  await ctl({ release: '0.0.9' }); ok('an older one is not offered', (await check()).status === 'current');
  await ctl({ release: 'none' }); let v = await check(); ok('no release page is said plainly', v.status === 'failed' && /GitHub/.test(v.error), JSON.stringify(v));
  ok('no dot on the dock yet', !(await dock.js(`!!document.querySelector('[aria-label*="update ready"]')`)));
  await ctl({ release: '9.9.9' }); const win = await page('general'); await button(win, 'Check for updates');
  ok('a newer one is offered with its notes', await until(async () => /AURA 9\.9\.9 is ready/.test(await text(win)) && /Spotify playlists\./.test(await text(win))), (await text(win)).slice(0, 400));
  ok("AURA's button on the dock gets a dot", await until(() => dock.js(`!!document.querySelector('[aria-label*="update ready"] i')`))); await win.shot(`${out}/update.png`, false);
  ok('nothing was downloaded to find out', !(await ctl()).log.some((l) => /setup\.exe/.test(l)));
  await ctl({ tamper: true }); await button(win, 'Update now'); v = await until(async () => { const v = await now(); return v.error && v; }); ok('a changed installer is thrown away', /not signed by AURA/.test(v?.error ?? '') && !(await invoke('held_back')).some((h) => h.startsWith('update')), JSON.stringify(v));
  await ctl({ tamper: false, release: '9.9.10' }); await check(); await invoke('updates_do', { action: 'install' }); v = await until(async () => { const v = await now(); return v.error && v; }); ok('one signed as another version is refused', !!v?.error && !(await invoke('held_back')).some((h) => h.startsWith('update')), JSON.stringify(v));
  await ctl({ release: '9.9.9' }); await check(); await button(win, 'Update now'); const held = await until(async () => (await invoke('held_back')).find((h) => h.startsWith('update'))); ok('the right one reaches the installer', held === 'update to 9.9.9 (3000000 bytes)', held);
  await until(async () => (await now()).status === 'installing'); await ctl({ release: mine }); await check(); ok('the dot goes again', await until(async () => !(await dock.js(`!!document.querySelector('[aria-label*="update ready"]')`))));
  if (win.logs.length) ok('settings console clean', false, win.logs[0].slice(0, 300));
});

await part('spotify', async () => {
  const now = () => invoke('spotify_now'); const is = (st) => until(async () => { const v = await now(); return v.status === st && v; });
  await set({ spotify: { enabled: false, clientId: '' } }); await is('off'); const id = `spot-${Date.now()}`;
  const monitor = (await invoke('monitors_list'))[0].key; await invoke('record_put', { kind: 'widget', id, data: { kind: 'spotify', monitor, x: 800, y: 300, w: 300, h: 320, rw: 1920, rh: 1032, config: {} } });
  try {
    const win = await page('music'); ok('it is off until asked for', /Connect to Spotify/.test(await text(win)) && !/Create app/.test(await text(win)));
    await set({ spotify: { enabled: true } }); await is('needs-id'); ok('the steps appear', await until(async () => /http:\/\/127\.0\.0\.1:8917\/callback/.test(await text(win)))); await win.shot(`${out}/spotify-settings.png`, false);
    await set({ spotify: { clientId: 'a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6' } }); ok('then it can sign in', !!(await is('sign-in')));
    const start = async () => { await invoke('held_back'); await invoke('spotify_do', { action: 'sign-in' }); const h = await until(async () => (await invoke('held_back')).find((h) => h.includes('/authorize?'))); const u = new URL(h.slice(5)); const q = Object.fromEntries(u.searchParams); await ctl({ challenge: q.code_challenge }); return q; };
    let q = await start(); ok('the browser is sent to approve it', q.response_type === 'code' && q.code_challenge_method === 'S256' && /playlist-read-private/.test(q.scope) && q.redirect_uri === 'http://127.0.0.1:8917/callback', JSON.stringify(q)); ok('and AURA waits', !!(await is('waiting')));
    ok('an answer nobody asked for is ignored', (await fetch(`${q.redirect_uri}?code=the-code&state=guess`)).status === 404 && (await now()).status === 'waiting');
    await fetch(`${q.redirect_uri}?error=access_denied&state=${q.state}`); let v = await is('sign-in'); ok('refusing is understood', /did not approve/.test(v?.error ?? ''), JSON.stringify(v));
    await start(); await invoke('spotify_do', { action: 'cancel' }); ok('cancelling ends it', !!(await is('sign-in'))); await sleep(300); ok('and nothing listens any more', await fetch('http://127.0.0.1:8917/').then(() => false, () => true));
    q = await start(); ok('the page says it worked', /connected to Spotify/.test(await (await fetch(`${q.redirect_uri}?code=the-code&state=${q.state}`)).text())); v = await is('ready'); ok('signed in, with the name', v?.name === 'Robin', JSON.stringify(v));
    const lists = await invoke('spotify_playlists'); ok('every page of playlists is read', lists.length === 53 && lists[0].name === 'Rainy Evenings' && lists[52].total === 53);
    ok('the widget lists them', await until(async () => /Rainy Evenings[\s\S]*1 song, Robin/.test(await text(desktop))), (await text(desktop)).slice(0, 300));
    await ctl({ clear: 1 }); await desktop.js(`document.querySelector('[aria-label="Play Rainy Evenings"]').click()`); ok('choosing one plays it', await until(async () => (await ctl()).log.includes('PLAY spotify:playlist:0')));
    await desktop.shot(`${out}/spotify-lists.png`); await desktop.js(`[...document.querySelectorAll('[role=radio],button')].find(b=>b.innerText==='Up next').click()`); ok('and the queue shows', await until(async () => /First Light[\s\S]*Second Rain[\s\S]*Third Star/.test(await text(desktop)))); await sleep(300); await desktop.shot(`${out}/spotify-next.png`);
    await ctl({ expire: 1, clear: 1 }); await Promise.all([invoke('spotify_queue'), invoke('spotify_playlists'), invoke('spotify_queue')]); ok('an expired key is replaced once, even when asked for thrice', (await ctl()).log.filter((l) => l.startsWith('TOKEN')).length === 1, (await ctl()).log.join());
    await ctl({ active: false, clear: 1 }); await invoke('spotify_play', { uri: 'spotify:playlist:3' }); ok('with Spotify idle, it plays on this PC', (await ctl()).log.some((l) => l.includes('device_id=pc')) && (await ctl()).log.includes('PLAY spotify:playlist:3'));
    await ctl({ devices: false }); await invoke('held_back'); const p = invoke('spotify_play', { uri: 'spotify:playlist:4' }); ok('with Spotify closed, it is opened', await until(async () => (await invoke('held_back')).includes('open spotify:'))); await ctl({ devices: true }); await p; ok('and plays once it is there', (await ctl()).log.includes('PLAY spotify:playlist:4'));
    await ctl({ active: true, product: 'free' }); ok('without Premium it says so', /Premium/.test(await refused('spotify_play', { uri: 'spotify:playlist:1' }))); await ctl({ product: 'premium', slow: 40 }); ok('being told to slow down is passed on', /40 seconds/.test(await refused('spotify_queue'))); await ctl({ slow: 0, listed: false }); ok('so is not being listed', /User Management/.test(await refused('spotify_queue'))); await ctl({ listed: true });
    ok('only playlists can be played', /not a playlist/.test(await refused('spotify_play', { uri: 'spotify:track:1' })));
    await ctl({ revoke: 1 }); await refused('spotify_queue'); v = await is('sign-in'); ok('a sign-in that ended asks for a new one', /sign in again/.test(v?.error ?? ''), JSON.stringify(v));
    q = await start(); await fetch(`${q.redirect_uri}?code=the-code&state=${q.state}`); await is('ready'); await invoke('spotify_do', { action: 'sign-out' }); ok('signing out works', !!(await is('sign-in')));
    const said = JSON.stringify(await invoke('settings_get')); ok('no key is kept in the settings', !/access-|refresh-/.test(said)); if (win.logs.length) ok('settings console clean', false, win.logs[0].slice(0, 300));
  } finally { await invoke('record_delete', { kind: 'widget', id }); await set({ spotify: { enabled: false, clientId: '' } }); }
});

await part('video', async () => {
  const dir = `${process.cwd()}\\tools\\out\\video\\`; const state = async () => Object.values(await invoke('video_state'))[0]; const glass = async () => Object.values(await invoke('wallpaper_current'))[0];
  ok('a sound file is refused', /no picture/.test(await refused('wallpaper_import', { paths: [dir + 'sound.mp4'] }))); ok('so is a broken one', /decoder|damaged/.test(await refused('wallpaper_import', { paths: [dir + 'broken.mp4'] }))); ok('and a tiny one', /too small/.test(await refused('wallpaper_import', { paths: [dir + 'tiny.mp4'] })));
  const [one, two] = await invoke('wallpaper_import', { paths: [dir + 'loop é.mp4', dir + 'halves.mkv'] }); const lib = await invoke('wallpaper_library'); ok('videos join the library', lib.filter((w) => [one, two].includes(w.id) && w.video && w.tags.includes('video')).length === 2);
  const home = `${process.env.LOCALAPPDATA}\\app.aura.desktop.dev\\wallpapers`; const mine = () => readdirSync(home).filter((f) => f.includes(one) || f.includes(two)); ok('each with its picture, and nothing half-copied', mine().length === 4 && !mine().some((f) => f.endsWith('.part')), mine().join());
  try {
    await set({ performance: { pauseWhenCovered: false }, wallpaper: { engine: 'aura', id: one, fit: 'fill' } });
    let v = await until(async () => { const v = await state(); return v?.ready && v.frames > 10 && v; }, 9000); ok('the video plays', !!v, JSON.stringify(await state())); const a = (await state()).frames; await sleep(3000); const b = (await state()).frames; ok('at its own 30 frames a second', b - a > 70 && b - a < 110, `${b - a} in 3 s`);
    ok('the glass uses its picture', (await glass()).id === one && existsSync((await glass()).file)); const first = (await state()).pid;
    const win = await page('wallpapers'); await until(async () => /loop é/.test(await text(win))); ok('the library marks it', /Video/.test(await text(win))); await sleep(600); await win.shot(`${out}/video-library.png`, false); await win.js(`document.querySelector('[aria-label="Close"]').click()`).catch(() => {});
    await set({ wallpaper: { id: two, fit: 'crop', focusX: 0, zoom: 2 } }); v = await until(async () => { const v = await state(); return v?.ready && v.pid !== first && v; }, 9000); ok('another takes its place', !!v && /\.mkv$/.test(v.file));
    process.kill(v.pid); ok('one that falls over is started again', !!(await until(async () => { const n = await state(); return n?.ready && n.pid !== v.pid; }, 12000)));
    await set({ wallpaper: { id: one, fit: 'fill' } }); await until(async () => (await state())?.file.endsWith('.mp4')); await invoke('wallpaper_remove', { id: one }); ok('removing it ends it and deletes only the copy', !mine().some((f) => f.includes(one)) && existsSync(dir + 'loop é.mp4'), mine().join());
    await set({ wallpaper: { id: two } }); await until(async () => (await state())?.ready); const last = (await state()).pid; await set({ wallpaper: { engine: 'windows' } }); ok('handing the desktop back ends the player', await until(async () => { try { process.kill(last, 0); return false; } catch { return !(await state()); } }));
  } finally { await set({ wallpaper: { engine: was.wallpaper.engine, id: was.wallpaper.id ?? null, fit: was.wallpaper.fit, focusX: was.wallpaper.focusX, zoom: was.wallpaper.zoom }, performance: { pauseWhenCovered: was.performance.pauseWhenCovered } }); await sleep(300); for (const i of [one, two]) await invoke('wallpaper_remove', { id: i }).catch(() => {}); }
  ok('nothing is left behind', mine().length === 0, mine().join());
});
await ctl({ reset: 1 }); const win = (await surfaces()).settings; await win?.js(`document.querySelector('[aria-label="Close"]')?.click()`).catch(() => {});
console.log(fail ? `${fail} failed` : 'all passed'); process.exit(0);
