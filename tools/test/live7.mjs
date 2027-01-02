// Dock folders, badges and dropping a file to pin it. Uses a scratch folder and a made-up messaging app.
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, utimesSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { surfaces, sleep } from './cdp.mjs';
const out = process.argv[2];
const only = process.argv[3];
let { desktop, dock } = await surfaces();
let fail = 0;
const ok = (n, g, x = '') => { if (!g) fail++; console.log(g ? 'ok  ' : 'FAIL', n, g ? '' : JSON.stringify(x)); };
const sect = async (n, f) => { if (only && only !== n) return; try { await f(); } catch (e) { ok(n + ' threw', false, e.message.slice(0, 400)); } };
const invoke = (c, a = {}) => desktop.js(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(c)}, ${JSON.stringify(a)})`);
const until = async (f, ms = 5000) => { const t = Date.now(); let v; while (Date.now() - t < ms) { v = await f(); if (v) return v; await sleep(70); } return v; };
const set = (patch) => invoke('settings_patch', { patch });
const items = async () => (await invoke('settings_get')).dock.items;
const icon = (title) => `([...document.querySelectorAll('[data-icon]')].find(b=>b.getAttribute('aria-label').startsWith(${JSON.stringify(title)})))`;
const button = (name) => `([...document.querySelectorAll('section button')].find(b=>(b.getAttribute('aria-label')||b.textContent).trim().startsWith(${JSON.stringify(name)})))`;
const section = () => dock.js(`(()=>{const e=document.querySelector('section');if(!e)return null;const r=e.getBoundingClientRect();return {name:e.getAttribute('aria-label'),files:[...e.querySelectorAll('li')].map(l=>l.innerText.trim()),x:r.x,y:r.y,r:r.right,b:r.bottom,W:innerWidth,H:innerHeight,pics:e.querySelectorAll('img').length}})()`);
const held = () => invoke('held_back');
const asked = async (want) => { const all = []; return (await until(async () => (all.push(...(await held())), all.some((h) => want.test(h))), 3000)) || (console.log('   held back:', all), false); };
const toast = (...a) => spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'tools/test/toast.ps1', ...a], { encoding: 'utf8' }).stderr;
const drop = (paths) => dock.js(`window.__TAURI_INTERNALS__.invoke('plugin:event|emit_to',{target:{kind:'Webview',label:window.__TAURI_INTERNALS__.metadata.currentWebview.label},event:'tauri://drag-drop',payload:{paths:${JSON.stringify(paths)},position:{x:900,y:300}}})`);

// An interrupted run can leave its scratch files pinned.
const before = (await items()).filter((i) => !/tools.out.files/.test(i.target));
await set({ dock: { items: before } });
const folder = resolve('tools/out/files/Stack Test');
rmSync(folder, { recursive: true, force: true }); mkdirSync(`${folder}/Inner`, { recursive: true });
['one.txt', 'two.txt', 'Three with a rather long name.txt'].forEach((n, i) => { writeFileSync(`${folder}/${n}`, 'x'.repeat(i * 2000)); utimesSync(`${folder}/${n}`, new Date(), new Date(Date.now() + (i + 1) * 60000)); });
await held();

await sect('stacks', async () => {
  await set({ dock: { stacks: true, stackSort: 'new' } });
  await drop([folder]);
  ok('dropping a folder pins it', await until(async () => (await items()).some((i) => i.target === folder)), await items());
  await until(() => dock.js(`!!${icon('Stack Test')}`));
  await dock.press(icon('Stack Test'));
  let s = await until(section);
  ok('a click opens it above the dock', s?.name === 'Stack Test' && s.x >= 0 && s.y >= 0 && s.r <= s.W && s.b < s.H - 60, s);
  ok('newest first', s?.files[0] === 'Three with a rather long name.txt' && s.files.length === 4, s?.files);
  ok('files have pictures', await until(async () => (await section())?.pics === 4), [await section(), await dock.js(`Promise.all(['one.txt','two.txt','Inner','Three with a rather long name.txt'].map(name=>window.__TAURI_INTERNALS__.invoke('stack_picture',{id:${icon('Stack Test')}.dataset.icon,name}).then(()=>'ok',e=>String(e))))`)]);
  await sleep(500); await dock.shot(`${out}/stack.png`);
  await dock.press(button('Newest first'));
  ok('sorting by name puts folders first', await until(async () => (await section())?.files[0] === 'Inner'), await section());
  ok('and is remembered', await until(async () => (await invoke('settings_get')).dock.stackSort === 'name'));
  await dock.press(icon('Stack Test')); await sleep(400);
  ok('a second click closes it', !(await section()));
  await dock.press(icon('Stack Test')); await until(section);
  await dock.press(`([...document.querySelectorAll('section li button')].find(b=>/one/.test(b.innerText)))`);
  ok('a file opens', await asked(/^open from stack/)); ok('and the stack closes', !(await section()));
  await dock.press(icon('Stack Test')); await until(section); await dock.press(button('Open in File Explorer'));
  ok('the whole folder opens in File Explorer', await asked(/^launch path/));
  await dock.press(icon('Stack Test')); await until(section); await dock.js(`document.documentElement.dispatchEvent(new MouseEvent('mouseleave'))`);
  ok('it closes once the pointer stays away', await until(async () => !(await section()), 2500));
  const id = (await items()).find((i) => i.target === folder).id;
  for (const name of ['..', '..\\notes.txt', 'C:\\Windows\\win.ini']) ok(`refuses ${name}`, await invoke('stack_open', { id, name, reveal: false }).then(() => false, () => true));
  ok('and folders that are not pinned', await invoke('stack_list', { id: 'nope', sort: 'new' }).then(() => false, () => true));
  for (let i = 0; i < 70; i++) writeFileSync(`${folder}/many ${i}.txt`, '');
  await dock.press(icon('Stack Test')); s = await until(section);
  ok('a full folder shows the first 60 and says how many more', s?.files.length === 60 && (await dock.js(`/14 more/.test(document.querySelector('section').innerText)`)), s);
  await sleep(600); await dock.shot(`${out}/stack-full.png`); await dock.press(button('Close'));
  for (const edge of ['left', 'right', 'top']) {
    await set({ dock: { edge } }); await sleep(1300); dock = (await surfaces()).dock;
    await dock.press(icon('Stack Test')); s = await until(section);
    ok(`fits on the screen from the ${edge}`, s && s.x >= 0 && s.y >= 0 && s.r <= s.W && s.b <= s.H, s);
    if (edge === 'left') { await sleep(500); await dock.shot(`${out}/stack-left.png`); }
    await dock.press(button('Close'));
  }
  await set({ dock: { edge: 'bottom', stacks: false } }); await sleep(1300); dock = (await surfaces()).dock; await held();
  await dock.press(icon('Stack Test')); ok('with stacks off it opens in File Explorer', (await asked(/^launch path/)) && !(await section()));
  await set({ dock: { stacks: true, stackSort: 'new' } });
  await drop([`${folder}\\one.txt`]); ok('dropping a file pins it', await until(async () => (await items()).some((i) => i.title === 'One')));
  await held(); await until(() => dock.js(`!!${icon('One')}`)); await dock.press(icon('One')); ok('and a click opens it', (await asked(/^launch path/)) && !(await section()));
  ok('the files are all still there', existsSync(`${folder}/one.txt`) && existsSync(`${folder}/Inner`));
});

await sect('bottom and top', async () => {
  await held(); await set({ general: { hideTaskbar: true } }); ok('hiding the taskbar is asked of Windows', await asked(/^taskbar hide true/));
  await set({ dock: { enabled: false } }); ok('but not without a dock', await asked(/^taskbar hide false/)); await set({ dock: { enabled: true } });
  await until(async () => (dock = (await surfaces()).dock)); await sleep(1200); await held();
  await dock.press('[data-icon]', 'right'); ok('the dock menu can bring it back', await until(() => dock.js(`/Show Windows taskbar/.test(document.querySelector('.menu')?.innerText)`)));
  await dock.shot(`${out}/dock-menu2.png`);
  await dock.press(`([...document.querySelectorAll('.menu button')].find(b=>/Show Windows taskbar/.test(b.innerText)))`); ok('and does', await until(async () => !(await invoke('settings_get')).general.hideTaskbar));
  await set({ dock: { panel: false } }); ok('the bar behind the icons can go', await until(() => dock.js(`getComputedStyle(document.querySelector('.glass-back')).display==='none'`))); await sleep(400); await dock.shot(`${out}/dock-bare.png`); await set({ dock: { panel: true } });
  const { notch } = await surfaces(); await invoke('focus_reset');
  const date = () => notch.js(`(()=>{const e=document.querySelector('[data-date]');if(!e)return null;const r=e.getBoundingClientRect(),g=document.querySelector('.notch').getBoundingClientRect(),t=[...document.querySelectorAll('[role=tab]')].at(-1).getBoundingClientRect();return {t:e.textContent,cut:r.left<t.right||r.right>g.right-10}})()`);
  // The longest date there is.
  await notch.js(`(()=>{const D=Date;window.RD=D;window.Date=class extends D{constructor(...a){a.length?super(...a):super(2026,8,30,21,47)}}})()`);
  for (const style of ['line', 'capsule']) { await set({ notch: { idle: style } }); await sleep(700); await notch.js(`document.querySelector('.notch').dispatchEvent(new PointerEvent('pointerover',{bubbles:true}))`); await sleep(1100); const d = await date(); ok(`the whole date fits the notch (${style})`, d && /Wednesday.*30|30.*September/.test(d.t) && !d.cut, d); await notch.shot(`${out}/notch-date.png`); await notch.js(`document.querySelector('.notch').dispatchEvent(new PointerEvent('pointerout',{bubbles:true,relatedTarget:document.documentElement}))`); await sleep(1100); }
  await notch.js('window.Date=window.RD'); await set({ notch: { idle: 'line' } });
});

await sect('badges', async () => {
  await set({ notifications: { enabled: true, place: 'corner' }, dock: { badges: true } });
  ok('access is allowed', await until(async () => (await invoke('notify_access')) === 'allowed'));
  await invoke('notify_remove', { ids: null }); await sleep(1500);
  await invoke('dock_pin', { target: `${folder}\\two.txt`, title: 'WhatsApp Test' });
  const label = () => dock.js(`${icon('WhatsApp Test')}?.getAttribute('aria-label')`);
  ok('no badge to begin with', (await until(label)) === 'WhatsApp Test', await label());
  const e = toast('-Title', 'Ann Example', '-Body', 'One', '-Tag', 'b1'); if (e) console.log(e); toast('-Title', 'Ben Example', '-Body', 'Two', '-Tag', 'b2');
  ok('two notifications, a badge of two', await until(async () => (await label()) === 'WhatsApp Test, 2 new', 7000), await label());
  await sleep(300); await dock.shot(`${out}/badge.png`);
  toast('-Title', 'Invoice', '-App', 'Aura.Test.Mail', '-Name', 'Mail Test', '-Tag', 'm1'); await until(async () => (await invoke('notify_list')).some((n) => n.title === 'Invoice'), 6000); await sleep(200);
  ok('other programs do not count', (await label()) === 'WhatsApp Test, 2 new', await label());
  toast('-Remove', '-Tag', 'b1'); ok('clearing one in Windows lowers it', await until(async () => (await label()) === 'WhatsApp Test, 1 new', 5000), await label());
  await set({ dock: { badges: false } }); ok('can be turned off', await until(async () => (await label()) === 'WhatsApp Test')); await set({ dock: { badges: true } });
  await until(async () => /1 new/.test(await label()));
  // Coming to the front, as the app reports it to the dock.
  const run = [{ key: 'x', name: 'WhatsApp Test', exe: 'x:\\whatsapptest.exe', aumid: 'Aura.Test.WhatsApp', windows: [{ hwnd: 1, title: 'Chat' }], active: true }];
  await set({ dock: { items: (await items()).filter((i) => i.title !== 'WhatsApp Test') } });
  await dock.js(`window.__TAURI_INTERNALS__.invoke('plugin:event|emit',{event:'dock:running',payload:${JSON.stringify(run)}})`);
  ok('opening the program marks them read', await until(async () => (await invoke('notify_list')).filter((n) => n.name === 'WhatsApp Test').every((n) => n.read)), await invoke('notify_list'));
  ok('but not those of others', (await invoke('notify_list')).find((n) => n.title === 'Invoice')?.read === false);
  await dock.js(`window.__TAURI_INTERNALS__.invoke('dock_running').then(p=>window.__TAURI_INTERNALS__.invoke('plugin:event|emit',{event:'dock:running',payload:p}))`);
  await invoke('notify_remove', { ids: null }); await set({ notifications: { enabled: false } }); toast('-Clean');
});
if (!only || only === 'stacks') {
  await dock.press(icon('Stack Test')); await until(section);
  await set({ dock: { items: before } }); ok('unpinning an open folder closes it', await until(async () => !(await section())));
}
await set({ dock: { items: before } });
rmSync(folder, { recursive: true, force: true });
const { logs } = (await surfaces()).dock; ok('no errors', !logs.length, logs);
console.log(fail ? `${fail} failed` : 'all passed'); process.exit(0);
