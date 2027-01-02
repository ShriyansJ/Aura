// The Windows utilities: quick settings, storage, apps, recorder, website blocking, and their widgets. Everything that
// would change the PC is held back by the app and only checked for being asked. The recorder draws a test picture.
import { execFileSync } from 'node:child_process';
import { connect } from 'node:net';
import { existsSync, mkdirSync, readdirSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
import { surfaces, sleep } from './cdp.mjs';
const out = process.argv[2];
const only = process.argv[3];
let s = await surfaces();
const { desktop, notch } = s;
let fail = 0;
const ok = (n, g, x = '') => { if (!g) fail++; console.log(g ? 'ok  ' : 'FAIL', n, g ? '' : JSON.stringify(x)); };
const sect = async (n, f) => { if (only && only !== n) return; const t = Date.now(); try { await f(); } catch (e) { ok(n + ' threw', false, e.message.slice(0, 400)); } console.log(`-- ${n} ${((Date.now() - t) / 1000).toFixed(1)}s`); };
const invoke = (c, a = {}) => desktop.js(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(c)}, ${JSON.stringify(a)})`);
const until = async (f, ms = 5000) => { const t = Date.now(); let v; while (Date.now() - t < ms) { v = await f(); if (v) return v; await sleep(70); } return v; };
const set = (patch) => invoke('settings_patch', { patch });
const clean = async (...kinds) => { for (const kind of kinds) for (const r of await invoke('records_list', { kind })) await invoke('record_delete', { kind, id: r.id }); };
const text = (p) => p.js('document.body.innerText');
const button = (name) => `([...document.querySelectorAll('button')].find(b=>(b.getAttribute('aria-label')||b.textContent).trim().startsWith(${JSON.stringify(name)})))`;
const open = async (id, arg) => {
  await invoke('tool_open', { id, arg });
  const p = await until(async () => (await surfaces())[id], 9000);
  if (!p) throw new Error(`${id} did not open`);
  await until(() => p.js(`document.querySelector('h1') && !!document.body.innerText`));
  await sleep(500);
  return p;
};
const windows = () => desktop.js(`window.__TAURI_INTERNALS__.invoke('plugin:window|get_all_windows')`);
const close = async (p, id) => { ok(`${id} has no errors`, !p.logs.length, p.logs); await p.press(button('Close')); ok(`${id} closes`, await until(async () => !(await windows()).includes(`app-${id}`))); };
const setValue = (p, sel, v) => p.js(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});const d=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e),'value');d.set.call(e,${JSON.stringify(v)});e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}))})()`);
const held = () => invoke('held_back');
const asked = async (want, ms = 3000) => { const all = []; return (await until(async () => (all.push(...(await held())), all.some((h) => want.test(h))), ms)) || (console.log('   held back:', all), false); };
const out_ = (d) => resolve('tools/out', d);
const win = (p) => p.replaceAll('/', '\\');

await sect('quick', async () => {
  await set({ performance: { power: 'off' } });
  const p = await open('quick');
  const first = await until(async () => { const m = await invoke('mixer_get'); return m.outputs.length && m; });
  ok('speakers and devices are read', first?.speakers && first.outputs.filter((d) => d.current).length === 1, first);
  await held();
  ok('tiles say how things are', await until(async () => /Night light\n(On|Off|In Windows)/.test(await text(p))), await text(p));
  await p.press(button('Night light'));
  ok('night light leads to Windows', await asked(/ms-settings:nightlight/));
  if (await p.js(`!!${button('Performance')}`)) {
    // A PC that is on high performance already has nothing to raise, so there the plan must be left alone.
    const high = /8c5e7fda/.test(execFileSync('powercfg', ['/getactivescheme'], { encoding: 'utf8' }));
    const plan = async (name, re) => { if (!high) return ok(name, await asked(re)); await sleep(700); const h = await held(); ok(`${name} (on high already, left alone)`, !h.some((x) => /power plan/.test(x)), h); };
    await p.press(button('Performance'));
    await plan('performance mode raises the power plan', /power plan: high performance/);
    ok('and says so', await until(async () => /Full power/.test(await text(p))), await text(p));
    await p.press(button('Performance'));
    await plan('and lowers it again', /power plan: as before/);
    ok('the old plan is not kept once restored', !(await invoke('quick_get')).power.active);
  } else console.log('   no high performance plan on this PC');
  if (await p.js(`!!${button('Wi-Fi')}`)) { await p.press(button('Wi-Fi')); ok('Wi-Fi switch is sent', await asked(/radio wifi (true|false)/)); }
  await setValue(p, '[aria-label="Speakers volume"]', '37');
  ok('speaker volume is sent', await asked(/speakers Some\(0.37\)/));
  await p.press('[aria-label^="Mute Speakers"],[aria-label^="Unmute Speakers"]');
  ok('speaker mute is sent', await asked(/speakers None Some\(/));
  await p.press('[aria-label^="Mute Microphone"],[aria-label^="Unmute Microphone"]');
  ok('microphone mute is sent', await asked(/mic None Some\(/));
  if (first.outputs.length > 1) {
    await p.press('[aria-label^="Speakers: "]');
    await p.press(`([...document.querySelectorAll('[aria-label="Speakers"] [role=radio]')].find(b=>b.ariaChecked==='false'))`);
    ok('choosing another device is sent', await asked(/^device /));
  }
  const mine = first.programs[0];
  if (mine) {
    await setValue(p, `[aria-label="${mine.name} volume"]`, '22');
    ok('a program gets its own volume', await until(async () => Math.abs((await invoke('mixer_get')).programs[0]?.volume - 0.22) < 0.01));
    await invoke('mixer_set', { what: mine.key, volume: mine.volume, muted: false });
  } else console.log('   the test player has no sound open');
  await sleep(1200); await p.shot(`${out}/quick.png`);
  await close(p, 'quick');
});

await sect('storage', async () => {
  const root = out_('disk');
  rmSync(root, { recursive: true, force: true });
  for (const [f, n] of [['Videos/holiday.mp4', 9e6], ['Videos/old/clip.mkv', 4e6], ['Pictures/a.jpg', 3e6], ['Pictures/b.png', 2e6], ['Music/song.flac', 2.5e6], ['Work/report.pdf', 1.2e6], ['Work/data.zip', 1.6e6], ['Games/engine.pak', 7e6], ['Games/levels/one.pak', 2e6], ['notes.txt', 4e5]]) { mkdirSync(`${root}/${f}`.replace(/\/[^/]+$/, ''), { recursive: true }); writeFileSync(`${root}/${f}`, Buffer.alloc(n)); }
  const p = await open('storage');
  ok('drives are listed with their free space', await until(async () => /free of/.test((await text(p)).replace(/\s+/g, ' '))), await text(p));
  await p.shot(`${out}/storage.png`);
  await p.press(button('See what fills'));
  ok('a drive starts being added up', await until(async () => /files so far/.test(await text(p))));
  await p.press(button('Stop'));
  ok('and can be stopped', await until(async () => /See what fills it/.test(await text(p))));
  // The folder dialog cannot be reached from here, so start the same scan it starts.
  await p.js(`window.__TAURI_INTERNALS__.invoke('plugin:event|emit',{event:'x'}).catch(()=>{})`);
  let done = null;
  await p.press(button('See what fills'));
  await invoke('storage_scan', { root: win(root) });
  ok('a folder is added up', await until(async () => /Games/.test(await text(p)) && /33 MB/.test(await text(p)), 6000), await text(p));
  const areas = await p.js(`Object.fromEntries([...document.querySelectorAll('button[title*=" file"]')].map(b=>{const r=b.getBoundingClientRect();return [b.title.split('\\n')[0],r.width*r.height]}))`);
  ok('areas match sizes', Math.abs(areas.Videos / areas.Games - 13 / 9) < 0.08, areas);
  ok('kinds add up', /Videos\s*13 MB/.test((await text(p)).replace(/\n/g, ' ')), await text(p));
  await sleep(200); await p.shot(`${out}/storage-map.png`);
  await p.press('button[title^="Videos"]');
  ok('going into a folder', await until(async () => /old/.test(await text(p)) && /Files in this folder/.test(await text(p))), await text(p));
  await held();
  await p.press(button('Show in File Explorer'));
  ok('shown in File Explorer', await asked(/reveal/));
  await p.press(`([...document.querySelectorAll('[role=radio]')].find(b=>b.textContent==='Largest files'))`);
  ok('largest files come first', await until(async () => (await p.js(`document.querySelector('main,li.group')?.innerText ?? ''`)).includes('holiday.mp4')), await text(p));
  await p.shot(`${out}/storage-files.png`);
  ok('a path that was not found is refused', await invoke('storage_reveal', { path: 'C:\\Windows\\win.ini' }).then(() => false, () => true));
  await p.press(button('Drives'));
  const temp = out_('temp');
  rmSync(temp, { recursive: true, force: true }); mkdirSync(temp, { recursive: true });
  writeFileSync(`${temp}/new.tmp`, 'x'.repeat(5000)); writeFileSync(`${temp}/old.tmp`, 'x'.repeat(40000));
  execFileSync('powershell', ['-NoProfile', '-Command', `$f=Get-Item '${win(temp)}\\old.tmp'; $f.CreationTime=$f.LastWriteTime=(Get-Date).AddDays(-20)`]);
  await p.press(button('Clean up leftovers'));
  ok('only old leftovers are offered', await until(async () => /40 KB, 1 file/.test(await text(p))), await text(p));
  await p.shot(`${out}/storage-clean.png`);
  await p.press(button('Delete 40 KB'));
  ok('they are deleted, new ones stay', await until(() => !existsSync(`${temp}/old.tmp`) && existsSync(`${temp}/new.tmp`)));
  ok('and it says what was freed', await until(async () => /Freed 40 KB from 1 file/.test(await text(p))), await text(p));
  await close(p, 'storage');
  ok('what was found is forgotten', await until(() => invoke('storage_folder', { id: 0 }).then(() => false, () => true)));
});

await sect('apps', async () => {
  const p = await open('apps');
  ok('installed apps are listed', await until(() => p.js(`document.querySelectorAll('[role=option]').length > 20`), 9000));
  await setValue(p, 'input', 'microsoft edge');
  ok('search narrows the list', await until(() => p.js(`(()=>{const l=document.querySelectorAll('[role=option]').length;return l>0&&l<8})()`)));
  const name = await p.js(`document.querySelector('[role=option] span span').textContent`);
  await held();
  await p.press('[role=option]');
  ok('details are shown', await until(async () => /Publisher/.test(await text(p)) && /Version/.test(await text(p))), await text(p));
  await until(() => p.js(`[...document.querySelectorAll('img')].length>=2&&[...document.querySelectorAll('img')].every(i=>i.complete&&i.naturalWidth)`)); await sleep(200); await p.shot(`${out}/apps.png`);
  if (await p.js(`!!${button('Open')}`)) { await p.press(button('Open')); ok('opens the app', await asked(/^open /)); }
  if (await p.js(`!!${button('Uninstall')}`)) {
    await p.press(button('Uninstall'));
    ok('asks before uninstalling', await until(async () => /This starts the uninstaller|Windows opens its list/.test(await text(p))) && !(await held()).length);
    await p.press(button('Cancel'));
    ok('cancel does nothing', !(await held()).length);
  } else console.log(`   ${name} cannot be removed`);
  // What an uninstalled program left. The folder is made up, and so is the program.
  const left = out_('left/Zephyr Notes'); mkdirSync(left, { recursive: true }); writeFileSync(`${left}/data.bin`, Buffer.alloc(5000)); mkdirSync(out_('left/Zephyr Other'), { recursive: true });
  await clean('removed'); await invoke('record_put', { kind: 'removed', id: 'removed-z', data: { name: 'Zephyr Notes 2.1', publisher: 'Nobody Inc', folder: null } });
  await p.press(button('Leftovers'));
  ok('leftovers are found by exact name', await until(async () => /Zephyr Notes 2\.1/.test(await text(p)) && /left.Zephyr Notes\n/.test(await text(p))) && !/Zephyr Other/.test(await text(p)), await text(p));
  await p.shot(`${out}/leftovers.png`); await held();
  await p.press(button('Move to Recycle Bin')); ok('asks before moving one', await until(() => p.js(`!!${button('Yes, move it')}`)) && !(await held()).length);
  await p.press(button('Yes, move it')); ok('then moves it to the Recycle Bin', await asked(/^recycle leftover$/));
  ok('only what was found can be moved', await invoke('leftovers_bin', { path: win(out_('left/Zephyr Other')) }).then(() => false, () => true));
  await until(() => p.js(`!${button('Moving')}`)); await p.press(button('Keep these')); ok('keeping them clears the entry', await until(async () => !(await invoke('records_list', { kind: 'removed' })).length));
  await p.press(button('Apps')); await until(() => p.js(`document.querySelectorAll('[role=option]').length > 20`), 9000); rmSync(out_('left'), { recursive: true });
  ok('an unknown app is refused', await invoke('program_uninstall', { id: 'user:nope' }).then(() => false, () => true));
  await close(p, 'apps');
});

await sect('record', async () => {
  const dir = out_('rec');
  rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  await clean('recording');
  await set({ recording: { folder: win(dir), fps: 60, quality: 'good' } });
  const p = await open('record');
  ok('ready, and says where', await until(async () => /Ready to record/.test(await text(p)) && /rec/.test(await text(p))), await text(p));
  await p.press(button('Start recording'));
  ok('the time runs', await until(async () => /0:02/.test(await text(p)), 8000), await text(p));
  ok('the notch shows it', await until(async () => /0:0\d/.test(await text(notch))), await text(notch));
  ok('a second one is refused', await invoke('record_start', { name: 'x' }).then(() => false, (e) => /Already/.test(e.message)));
  await p.shot(`${out}/record-on.png`);
  await notch.shot(`${out}/notch-rec-idle.png`);
  await notch.mouse('mouseMoved', 480, 3); await sleep(900);
  await notch.shot(`${out}/notch-rec.png`);
  await notch.press(button('Stop recording'));
  await notch.mouse('mouseMoved', 480, 220);
  ok('stopping saves it', await until(async () => /Ready to record/.test(await text(p)) && readdirSync(dir).length === 1, 9000), readdirSync(dir));
  const file = `${dir}/${readdirSync(dir)[0]}`;
  ok('named by date', /Recording 20\d\d-\d\d-\d\d \d\d\.\d\d\.\d\d\.mp4$/.test(file), file);
  const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]));
  const v = info.streams.find((x) => x.codec_type === 'video');
  ok('a real video at the chosen rate', v?.codec_name === 'h264' && eval(v.avg_frame_rate) > 30 && Number(info.format.duration) > 1.8, [v?.codec_name, v?.avg_frame_rate, info.format.duration]);
  ok('it is listed', await until(async () => /Recording 20/.test(await text(p))), await text(p));
  await held();
  await p.press(button('Play'));
  ok('plays', await asked(/open from recording/));
  await sleep(700); await p.shot(`${out}/record.png`);
  await p.press(button('Take off this list'));
  ok('forgetting one keeps the file', await until(async () => !/Recording 20/.test(await text(p))) && existsSync(file));
  await close(p, 'record');
  await set({ recording: { folder: null } });
});

await sect('block', async () => {
  await set({ blocking: { enabled: false, now: false, focus: true, sites: [], schedule: [] } });
  await invoke('focus_reset'); await held();
  const p = await open('block');
  ok('asks first', /proxy setting for your account/.test(await text(p)));
  await p.shot(`${out}/block-start.png`);
  await p.press(button('Allow'));
  await until(() => p.js(`!!document.querySelector('[aria-label="Site to block"]')`));
  const add = async (t) => { await setValue(p, '[aria-label="Site to block"]', t); await p.key('Enter', 'Enter', 13); await p.press(button('Add')); };
  await setValue(p, '[aria-label="Site to block"]', 'nonsense'); await p.press(button('Add'));
  ok('nonsense is explained', await until(async () => /Type an address/.test(await text(p))));
  await setValue(p, '[aria-label="Site to block"]', 'https://www.example.com/page'); await p.press(button('Add'));
  await p.press(button('Add reddit.com'));
  ok('sites are kept', await until(async () => { const b = (await invoke('settings_get')).blocking.sites; return b.join() === 'example.com,reddit.com'; }), (await invoke('settings_get')).blocking);
  ok('nothing is changed yet', !(await held()).some((h) => /rules-/.test(h)));
  await p.press(button('Block now'));
  const st = await until(async () => { const b = await invoke('block_state'); return b.active && b; });
  ok('block starts', st?.why === 'now', st);
  ok('the proxy setting would be changed', await asked(/proxy Proxy.*127\.0\.0\.1:\d+\/rules-/));
  const rules = await (await fetch(st.rules)).text();
  const box = vm.createContext({}); vm.runInContext(rules, box);
  const via = (h) => vm.runInContext(`FindProxyForURL('https://${h}/', '${h}')`, box);
  ok('listed sites and their subdomains are refused', [via('example.com'), via('old.reddit.com'), via('WWW.EXAMPLE.COM')].every((x) => x.startsWith('PROXY 127.0.0.1')), rules);
  ok('everything else goes straight out', [via('notexample.com'), via('example.com.evil.org'), via('windows.com')].every((x) => x === 'DIRECT'));
  await p.shot(`${out}/block.png`);
  // A real browser with the same rules: hidden, with its own empty profile.
  const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
  const dir = out_('edge'); rmSync(dir, { recursive: true, force: true });
  const visit = (u) => { try { return execFileSync(edge, ['--headless=new', '--disable-gpu', '--no-first-run', `--user-data-dir=${win(dir)}`, `--proxy-pac-url=${st.rules}`, '--dump-dom', u], { timeout: 25000, stdio: ['ignore', 'pipe', 'ignore'] }).toString(); } catch (e) { return 'ERR ' + e.message; } };
  // Browsers try the secure address first and then show their own "cannot connect" page, so look for what is missing.
  if (existsSync(edge)) { const [no, yes] = [visit('http://example.com/'), visit('http://example.net/')]; ok('a browser cannot open a listed site', !/Example Domain/.test(no), no.slice(0, 200)); ok('and opens others as usual', /Example Domain/.test(yes), yes.slice(0, 200)); }
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  const port = Number(new URL(st.rules).port);
  const tunnel = await new Promise((done) => { const c = connect(port, '127.0.0.1', () => c.write('CONNECT example.com:443 HTTP/1.1\r\n\r\n')); c.on('data', (d) => done(String(d).slice(0, 12))); c.on('error', () => done('')); });
  ok('secure connections are refused too', tunnel === 'HTTP/1.1 403', tunnel);
  await p.press(button('Stop blocking'));
  ok('stopping restores the setting', await asked(/proxy Proxy \{ flags: \d+, script: "" \}|proxy check/));
  ok('and stops answering', await until(() => new Promise((d) => { const c = connect(port, '127.0.0.1', () => (c.destroy(), d(false))); c.on('error', () => d(true)); })));
  await invoke('focus_start', { mode: 'work', minutes: 5, day: '2027-01-01', label: 'Focus' });
  ok('a focus session blocks', await until(async () => (await invoke('block_state')).why === 'focus'));
  await invoke('focus_toggle');
  ok('pausing lifts it', await until(async () => !(await invoke('block_state')).active));
  await invoke('focus_reset');
  await p.press(button('Add hours'));
  ok('hours are added', await until(async () => (await invoke('settings_get')).blocking.schedule.length === 1));
  const d = new Date(); const pad = (n) => String(n).padStart(2, '0'); const later = new Date(d.getTime() + 36e5);
  await set({ blocking: { schedule: [{ days: [0, 1, 2, 3, 4, 5, 6], from: `${pad(d.getHours())}:${pad(d.getMinutes())}`, to: `${pad(later.getHours())}:${pad(later.getMinutes())}` }] } });
  ok('a schedule blocks until its end', await until(async () => { const b = await invoke('block_state'); return b.why === 'schedule' && b.until === `${pad(later.getHours())}:${pad(later.getMinutes())}`; }), await invoke('block_state'));
  await sleep(200); await p.shot(`${out}/block-schedule.png`);
  await set({ blocking: { enabled: false } });
  ok('withdrawing permission ends it', await until(async () => !(await invoke('block_state')).active));
  await close(p, 'block');
});

await sect('widgets', async () => {
  await clean('widget', 'shelf', 'link');
  const W = await desktop.js('innerWidth'); const H = await desktop.js('innerHeight');
  const monitor = await desktop.js('window.__AURA__.monitor.key');
  const put = (id, kind, x, y, w, h) => invoke('record_put', { kind: 'widget', id, data: { kind, monitor, x, y, w, h, rw: W, rh: H, config: {} } });
  await put('v', 'volume', 30, 30, 290, 200); await put('s', 'storage', 340, 30, 290, 130); await put('f', 'shelf', 650, 30, 320, 200); await put('r', 'reading', 990, 30, 300, 230);
  ok('space on the drives is shown', await until(async () => /free/.test(await text(desktop))), await text(desktop));
  const file = out_('disk/notes.txt'); mkdirSync(out_('disk'), { recursive: true }); writeFileSync(file, 'hi'); const pic = out_('files'); mkdirSync(pic, { recursive: true });
  await until(() => desktop.js(`document.body.innerText.includes('Drop files here')`));
  const at = await desktop.js(`(()=>{const e=[...document.querySelectorAll('h2')].find(h=>h.textContent==='Shelf').closest('.flex-col').getBoundingClientRect();return {x:(e.x+e.width/2)*devicePixelRatio,y:(e.y+e.height/2)*devicePixelRatio}})()`);
  const drop = (x, y) => desktop.js(`window.__TAURI_INTERNALS__.invoke('plugin:event|emit_to',{target:{kind:'Webview',label:window.__TAURI_INTERNALS__.metadata.currentWebview.label},event:'tauri://drag-drop',payload:{paths:[${JSON.stringify(win(file))}],position:{x:${x},y:${y}}}})`);
  await drop(5, H * 0.9); await sleep(300);
  ok('files dropped elsewhere are ignored', !(await invoke('shelf_list')).length);
  await drop(at.x, at.y);
  ok('a dropped file is on the shelf', await until(async () => /notes\.txt/.test(await text(desktop))), await text(desktop));
  await held();
  const b = await desktop.at('button[title*="drag it out"]');
  await desktop.js(`document.querySelector('button[title*="drag it out"]').dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true}))`);
  ok('dragging it out hands Windows the file', await asked(/^drag 1/));
  await desktop.js(`document.querySelector('button[title*="drag it out"]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`);
  ok('double-click opens it', await asked(/open from shelf/), b);
  unlinkSync(file);
  await put('f', 'shelf', 650, 30, 321, 200); await invoke('shelf_add', { paths: [win(pic)] });
  ok('a deleted file is marked', await until(async () => /Clear missing/.test(await text(desktop))), await text(desktop));
  await desktop.press(button('Clear missing'));
  ok('and can be cleared', await until(async () => { const l = await invoke('shelf_list'); return l.length === 1 && !l[0].missing; }), await invoke('shelf_list'));
  const { createServer } = await import('node:http');
  const web = createServer((_, r) => r.end('<html><head><title>\n A long &amp; slow read </title></head>')).listen(0, '127.0.0.1'); await sleep(50);
  const url = `http://localhost.test.example:${web.address().port}/a`;
  ok('page titles are read', (await invoke('link_title', { url: `http://127.0.0.1:${web.address().port}/a` })) === 'A long & slow read');
  await setValue(desktop, '[aria-label="Add a link"]', 'nope'); await desktop.js(`document.querySelector('[aria-label="Add a link"]').form.requestSubmit()`);
  ok('a wrong address is explained', await until(async () => /not a web address/.test(await text(desktop))));
  await setValue(desktop, '[aria-label="Add a link"]', url); await desktop.js(`document.querySelector('[aria-label="Add a link"]').form.requestSubmit()`);
  ok('a link is kept', await until(async () => (await invoke('records_list', { kind: 'link' })).length === 1));
  web.close();
  await sleep(700); await desktop.shot(`${out}/widgets6.png`);
  ok('no errors on the desktop', !desktop.logs.length, desktop.logs);
  await clean('widget', 'shelf', 'link');
});

await sect('edit', async () => {
  await clean('widget');
  const W = await desktop.js('innerWidth'); const H = await desktop.js('innerHeight');
  const monitor = await desktop.js('window.__AURA__.monitor.key');
  await invoke('record_put', { kind: 'widget', id: 'n', data: { kind: 'notes', monitor, x: 100, y: 100, w: 250, h: 200, rw: W, rh: H, config: {} } });
  await invoke('desktop_edit', { on: true });
  const row = async () => (await invoke('records_list', { kind: 'widget' })).find((r) => r.id === 'n');
  const grip = await until(() => desktop.at('.cursor-nwse-resize'));
  await sleep(500);
  const [x, y] = await desktop.at('.cursor-nwse-resize');
  await desktop.mouse('mouseMoved', x, y);
  await desktop.mouse('mousePressed', x, y, { button: 'left', buttons: 1, clickCount: 1 });
  for (let i = 1; i <= 6; i++) await desktop.mouse('mouseMoved', x + i * 20, y + i * 10, { button: 'left', buttons: 1 });
  await desktop.mouse('mouseReleased', x + 120, y + 60, { button: 'left', clickCount: 1 });
  let r = await until(async () => { const r = await row(); return r.w > 300 && r; });
  ok('the corner resizes', Math.abs(r?.w - 370) <= 8 && Math.abs(r?.h - 260) <= 8, [grip, r]);
  await desktop.js(`document.querySelector('[aria-label^="Note."]').focus()`);
  const was = await row();
  await desktop.key('ArrowRight', 'ArrowRight', 39);
  ok('arrow keys move', await until(async () => (await row()).x === was.x + 8), [was, await row()]);
  await desktop.press(button('Hide this widget'));
  ok('hiding is kept', await until(async () => (await row()).hidden === true));
  await invoke('desktop_edit', { on: false });
  ok('a hidden widget is gone outside editing', await until(() => desktop.js(`!document.querySelector('.glass')`)));
  const pics = ['one', 'two'].map((n) => { const f = out_(`files/${n}.bmp`); const b = Buffer.alloc(54 + 64 * 48 * 3, n === 'one' ? 90 : 200); b.write('BM'); b.writeUInt32LE(b.length, 2); b.writeUInt32LE(0, 6); b.writeUInt32LE(54, 10); b.writeUInt32LE(40, 14); b.writeInt32LE(64, 18); b.writeInt32LE(48, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28); b.fill(0, 30, 54); mkdirSync(out_('files'), { recursive: true }); writeFileSync(f, b); return win(f); });
  const images = await invoke('photos_import', { paths: pics });
  for (const [id, style, x] of [['p1', 'prints', 40], ['p2', 'panel', 400]]) await invoke('record_put', { kind: 'widget', id, data: { kind: 'photos', monitor, x, y: 60, w: 300, h: 220, rw: W, rh: H, config: { images, style } } });
  ok('photos are shown both ways', await until(() => desktop.js(`(()=>{const l=[...document.images].filter(i=>i.naturalWidth===64||/asset/.test(i.src));return l.length>=2&&l.every(i=>i.complete&&i.naturalWidth)})()`)), images);
  await sleep(500); await desktop.shot(`${out}/photos.png`);
  await clean('widget');
});

await sect('pages', async () => {
  const shots = { system: /Utilities/, gaming: /Power plan/, performance: /Power plan/ };
  for (const [page, want] of Object.entries(shots)) {
    await invoke('settings_open', { page }); const w = await until(async () => (await surfaces()).settings, 9000);
    ok(`${page} page`, await until(async () => want.test(await text(w)) && !/Not built yet/.test(await text(w))), await text(w));
    await sleep(400); await w.shot(`${out}/set-${page}.png`);
  }
});
console.log(fail ? `${fail} FAILED` : 'all passed');
process.exit(fail ? 1 : 0);
