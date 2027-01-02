// The bell on the dock and everything behind it, with notifications from made-up apps. Usage: node live15.mjs <dir>
import { spawn } from 'node:child_process';
import { surfaces, sleep } from './cdp.mjs';
const [out] = process.argv.slice(2);
let { desktop, dock } = await surfaces(); let fail = 0;
const ok = (n, g, x = '') => { if (!g) fail++; console.log(g ? 'ok  ' : 'FAIL', n, g ? '' : x); };
const invoke = (c, a = {}) => desktop.js(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(c)}, ${JSON.stringify(a)})`);
const set = (patch) => invoke('settings_patch', { patch });
const until = async (f, ms = 6000) => { const t = Date.now(); let v; while (Date.now() - t < ms) { v = await f(); if (v) return v; await sleep(60); } return v; };
const toast = (...a) => new Promise((done) => spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'tools/test/toast.ps1', ...a]).on('exit', done));
const chat = (title, body, tag) => toast('-Title', title, '-Body', body, '-Tag', tag); const mail = (title, body, tag) => toast('-App', 'Aura.Test.Mail', '-Name', 'Mail Test', '-Title', title, '-Body', body, '-Tag', tag);
const list = () => invoke('notify_list');
const HUB = '[aria-label="Notification centre"]', BELL = '[data-panel="hub"]';
const hub = () => dock.js(`document.querySelector('${HUB}')?.innerText ?? null`); const bell = () => dock.js(`document.querySelector('${BELL}')?.getAttribute('aria-label') ?? null`);
const open = async () => { await dock.press(BELL); return until(async () => (await hub()) !== null, 2000); };
const shut = async () => { await dock.press(BELL); return until(async () => (await hub()) === null, 2000); };
const inside = () => dock.js(`(()=>{const e=document.querySelector('${HUB}');if(!e)return null;const r=e.getBoundingClientRect(),b=document.querySelector('${BELL}').getBoundingClientRect();return [r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight, !(r.left<b.right&&b.left<r.right&&r.top<b.bottom&&b.top<r.bottom), [r.left,r.top,r.width,r.height,innerWidth,innerHeight].join()]})()`);
const keep = await invoke('settings_get');
try {
  await set({ dock: { enabled: true, edge: 'bottom', autoHide: false, showClock: true, showBell: true, panel: true }, notifications: { enabled: false, quiet: false, sound: 'none', place: 'corner', seconds: 3 }, companion: { wander: false } }); await sleep(900); ({ dock } = await surfaces());
  ok('the bell is on the dock', (await bell()) === 'Notifications', await bell()); ok('it opens', await open());
  ok('and offers to turn notifications on', /Turn on/.test(await hub()), await hub()); await sleep(400); await dock.shot(`${out}/hub-off.png`);
  await dock.press(`([...document.querySelectorAll('${HUB} button')].find(b=>b.innerText==='Turn on'))`); ok('which works', await until(async () => (await invoke('notify_access')) === 'allowed' && (await invoke('settings_get')).notifications.enabled));
  await sleep(1300); await invoke('notify_remove', { ids: null }); ok('with nothing waiting it says so', await until(async () => /Nothing new/.test(await hub())), await hub()); ok('a second click closes it', await shut());
  await Promise.all([chat('Ann Example', 'See you at the station at six?', 'h1'), mail('Invoice', 'Your order has shipped and should be with you on Tuesday.', 'h2')]);
  await Promise.all([chat('Ben Example', 'Did you see this?', 'h3'), chat('Cleo Example', 'Lunch tomorrow?', 'h4'), chat('Dan Example', 'Running late, sorry', 'h5')]);
  ok('the bell counts them', await until(async () => (await bell()) === 'Notifications, 5 new'), await bell()); await dock.shot(`${out}/hub-count.png`);
  await open(); await sleep(500); await dock.shot(`${out}/hub.png`); await desktop.shot(`${out}/hub-desk.png`);
  const groups = await dock.js(`[...document.querySelectorAll('${HUB} section')].map(e=>[e.getAttribute('aria-label'),e.querySelectorAll('[aria-label^="Dismiss"]').length])`);
  ok('they are grouped by app, a few of each', groups.length === 2 && groups.find((g) => g[0] === 'WhatsApp Test')?.[1] === 3 && groups.find((g) => g[0] === 'Mail Test')?.[1] === 1, JSON.stringify(groups));
  const at = await inside(); ok('it fits, clear of the bell', at[0] && at[1], at[2]);
  await dock.press(`([...document.querySelectorAll('${HUB} button')].find(b=>b.innerText==='Show 1 more'))`); ok('the rest can be shown', await until(() => dock.js(`document.querySelectorAll('${HUB} section[aria-label="WhatsApp Test"] [aria-label^="Dismiss"]').length===4`)));
  await dock.press('[aria-label="Dismiss Ben Example"]'); ok('one can be dismissed', await until(async () => !(await list()).some((n) => n.title === 'Ben Example') && !/Ben Example/.test(await hub())));
  await dock.press('[aria-label="Clear everything from Mail Test"]'); ok('or all from one app', await until(async () => (await list()).length === 3 && !/Invoice/.test(await hub())), (await list()).length);
  await shut(); ok('what was looked at is no longer new', await until(async () => (await bell()) === 'Notifications'), await bell()); ok('but it is kept', (await list()).length === 3);
  // Do not disturb.
  await open(); await dock.press(`${HUB} [role=switch]`); ok('do not disturb turns on', await until(async () => (await invoke('settings_get')).notifications.quiet === true)); await sleep(300); await dock.shot(`${out}/hub-quiet.png`); await shut();
  const t = (await surfaces()).toasts; await chat('Eve Example', 'Hello?', 'h6');
  ok('then one waits under the bell', await until(async () => (await bell()) === 'Notifications, 1 new'), await bell()); ok('without popping up', !/Eve Example/.test(await t.js('document.body.innerText')));
  await invoke('notify_app_set', { id: 'Aura.Test.Mail', key: 'priority', on: true }); await mail('Urgent', 'Read this', 'h7'); ok('priority apps still get through', await until(async () => /Urgent/.test(await t.js('document.body.innerText')))); await t.press('[aria-label="Dismiss"]'); await invoke('notify_app_set', { id: 'Aura.Test.Mail', key: 'priority', on: false });
  await set({ notifications: { quiet: false } }); await chat('Fay Example', 'And now?', 'h8'); ok('off again, they pop up', await until(async () => /Fay Example/.test(await t.js('document.body.innerText'))));
  await open(); await dock.press(`${HUB} [aria-label="Clear all"]`); ok('everything can be cleared', await until(async () => !(await list()).length && /Nothing new/.test(await hub()))); await shut();
  // Every edge, and the switch in the settings.
  await Promise.all(['i1', 'i2', 'i3', 'i4'].map((x) => mail(`Letter ${x}`, 'Some words in it', x)));
  for (const edge of ['left', 'right', 'top']) { await set({ dock: { edge } }); await sleep(900); ({ dock } = await surfaces()); await open(); await sleep(350); const r = await inside(); ok(`it fits on the ${edge}`, r?.[0] && r[1], r?.[2]); await dock.shot(`${out}/hub-${edge}.png`); await shut(); }
  await set({ dock: { edge: 'bottom', showBell: false } }); await sleep(900); ({ dock } = await surfaces()); ok('the bell can be left off', (await bell()) === null);
  if (dock.logs.length) ok('console clean', false, dock.logs[0].slice(0, 300));
} catch (e) { ok('threw', false, e.stack.slice(0, 400)); }
await invoke('notify_remove', { ids: null }); await set({ dock: { edge: keep.dock.edge, autoHide: keep.dock.autoHide, panel: keep.dock.panel, showBell: true }, notifications: keep.notifications, companion: { wander: keep.companion.wander } }); await toast('-Clean');
console.log(fail ? `${fail} failed` : 'all passed'); process.exit(0);
