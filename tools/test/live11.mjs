// The search box, the dock's calendar, the cat's meals and things, backups and the speed check. Usage: node live11.mjs <dir> [cat|calendar|find|backup|speed]
import { existsSync, readdirSync } from 'node:fs';
import { surfaces, sleep } from './cdp.mjs';
const [out, only] = process.argv.slice(2);
const all = await surfaces(); const { desktop, dock, companion } = all;
let fail = 0;
const ok = (n, g, x = '') => { if (!g) fail++; console.log(g ? 'ok  ' : 'FAIL', n, g ? '' : x); };
const invoke = (c, a = {}) => desktop.js(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(c)}, ${JSON.stringify(a)})`);
const set = (patch) => invoke('settings_patch', { patch });
const until = async (f, ms = 6000) => { const t = Date.now(); let v; while (Date.now() - t < ms) { v = await f(); if (v) return v; await sleep(60); } return v; };
const text = (w) => w.js('document.body.innerText');
const today = await desktop.js(`(()=>{const d=new Date(),p=n=>String(n).padStart(2,'0');return d.getFullYear()+'-'+p(d.getMonth()+1)+'-'+p(d.getDate())})()`);
const sect = async (n, f) => { if (only && only !== n) return; try { await f(); } catch (e) { ok(`${n} threw`, false, e.stack.slice(0, 400)); } };
const settings = async (page) => { await invoke('settings_open', { page }); return until(async () => { const w = (await surfaces()).settings; return w && (await w.js(`!!document.querySelector('[role=search]')`)) ? w : null; }); };
const keep = await invoke('settings_get');
const made = []; const put = async (kind, data) => { const id = await desktop.js('crypto.randomUUID()'); made.push([kind, id]); await invoke('record_put', { kind, id, data }); return id; };
const logs = []; const log = async (kind, value, reference = '') => logs.push([kind, await invoke('log_add', { kind, reference, day: today, value })]);
await set({ general: { hideTaskbar: false }, dock: { edge: 'bottom', hideMaximised: true, autoHide: false, showClock: true }, companion: { enabled: true, wander: false, pos: null, followCursor: false, speech: true } });

await sect('cat', async () => {
  const look = () => companion.js(`(()=>{const c=document.querySelector('[data-cat]'),t=document.querySelector('[data-thing]');return {anim:c?.dataset.cat,layers:c?.style.backgroundImage??'',thing:t?.dataset.thing,at:t?.style.backgroundPositionX}})()`);
  const before = (await invoke('bond_days')).find((d) => d.day === today)?.meals ?? 0;
  await set({ companion: { neck: 'bell', head: 'crown', bed: null } });
  ok('it wears its collar', await until(async () => /wear\/bell/.test((await look()).layers)), JSON.stringify(await look()));
  ok('but nothing it has not earned', !/crown/.test((await look()).layers));
  await companion.press('[role=button]', 'right'); const tray = await until(async () => { const w = (await surfaces()).meal; return w && (await w.js(`!!document.querySelector('[data-food]')`)) ? w : null; }); await sleep(400); await tray.press('[data-food="kibble"]');
  const seen = []; const t = Date.now(); let shots = 0;
  while (Date.now() - t < 16000) { const l = await look(); const k = `${l.anim} ${l.thing ?? '-'} ${l.at ?? ''}`; if (seen.at(-1) !== k) { seen.push(k); if (shots < 6 && l.anim !== 'pet') await companion.shot(`${out}/meal${shots++}.png`); } if (l.anim === 'pet' && seen.some((x) => x.startsWith('groom'))) break; await sleep(50); }
  const order = [...new Set(seen.map((s) => s.split(' ')[0]))].filter((a) => ['sniff', 'eat', 'lick', 'groom', 'pet'].includes(a));
  ok('a right-click feeds it: sniffs, eats, licks, washes, and is pleased', order.join() === 'sniff,eat,lick,groom,pet', seen.join(' | '));
  ok('the bowl empties as it eats', new Set(seen.filter((s) => /kibble/.test(s)).map((s) => s.split(' ')[2])).size === 5, seen.join(' | '));
  ok('and is gone when it washes', seen.some((s) => s.startsWith('groom -')));
  ok('it says thank you', await until(async () => /Thank you/.test(await text(companion))));
  ok('the meal counts once', (await until(async () => (await invoke('bond_days')).find((d) => d.day === today)?.meals === before + 1)), JSON.stringify(await invoke('bond_days')));
  // Time together brings new things.
  await set({ companion: { seen: 2, neck: 'bow', toy: 'yarn' } }); for (let i = 0; i < 4; i++) await log('focus', 25, 'work'); await log('active', 600);
  const have = await until(async () => (await invoke('settings_get')).companion.seen > 2); ok('a new thing is announced', have && (await until(async () => /New:|new things/.test(await text(companion)), 3000)), await text(companion)); await companion.shot(`${out}/new.png`);
  const w = await settings('companion'); await until(() => w.js(`!!document.querySelector('[data-line="Its things"]')`));
  ok('its page shows hearts and what is next', /Next: /.test(await text(w)) && /hearts to go/.test(await text(w)));
  ok('locked things cannot be chosen', await w.js(`document.querySelector('[role=radio][aria-label^="Crown, at"]')?.disabled`));
  ok('its food is listed, earned or not', await w.js(`['Dry food','Milk'].every(n=>document.querySelector('[role=listitem][aria-label="'+n+'"]'))&&!!document.querySelector('[role=listitem][aria-label^="Birthday cake, at"]')`));
  await sleep(600); await w.shot(`${out}/catpage.png`, false); await w.js(`document.querySelector('[data-line="Its things"]').scrollIntoView({block:'center'})`); await sleep(400); await w.shot(`${out}/things.png`, false);
  ok('without errors', !companion.logs.length && !w.logs.length, JSON.stringify([companion.logs, w.logs]).slice(0, 400)); w.close();
});
await sect('calendar', async () => {
  const id = await put('plan', { day: today, text: 'Dentist', color: 2, kind: 'event', start: '14:30', end: '15:00' }); const task = await put('plan', { day: today, text: 'Water the plants', color: 3, kind: 'task' });
  const c = await until(() => dock.at('[data-clock]')); const label = await dock.js(`document.querySelector('[data-clock]').ariaLabel`);
  const num = await dock.js('new Date().getDate()'); ok('the dock shows the date', label.includes(String(num)) && /\d:\d\d/.test(label), label);
  ok('nothing in the tray is cut off', await dock.js(`(()=>{const p=document.querySelector('[data-clock]');return [...p.parentElement.querySelectorAll('button')].every(b=>b.scrollWidth<=b.clientWidth+1)&&[...p.children].every(x=>x.scrollWidth<=x.clientWidth+1)})()`));
  await dock.press('[data-clock]'); ok('clicking it opens the month', await until(() => dock.at('[aria-label="Calendar"]')));
  ok('with today marked and its plans beside it', await until(async () => (await dock.js(`document.querySelector('[aria-current=date]')?.innerText.trim()`)) === String(num) && /Dentist[\s\S]*14:30/.test(await text(dock))), await text(dock));
  await sleep(500); await dock.shot(`${out}/month.png`);
  ok('it fits above the dock', await dock.js(`(()=>{const r=document.querySelector('[aria-label="Calendar"]').getBoundingClientRect(),b=document.querySelector('[data-clock]').getBoundingClientRect();return r.top>=0&&r.left>=0&&r.right<=innerWidth&&r.bottom<=b.top})()`));
  await dock.press('[role=checkbox][aria-label="Water the plants"]'); ok('a task can be ticked off there', await until(async () => (await invoke('records_list', { kind: 'plan' })).find((p) => p.id === task)?.done));
  await dock.press('[aria-label="Next month"]'); const next = await dock.js(`new Intl.DateTimeFormat(undefined,{month:'long'}).format(new Date(new Date().getFullYear(),new Date().getMonth()+1,1))`); ok('months can be turned', (await text(dock)).includes(next)); await dock.press('([...document.querySelectorAll("[aria-label=Calendar] button")].find(b=>b.innerText==="Today"))');
  await dock.press('[data-clock]'); await sleep(200); ok('a second click closes it', !(await dock.at('[aria-label="Calendar"]')));
  await dock.press('[data-clock]'); await until(() => dock.at('[aria-label="Calendar"]')); await dock.press('([...document.querySelectorAll("[aria-label=Calendar] button")].find(b=>b.innerText==="Open planner"))');
  const p = await until(async () => (await surfaces()).planner); ok('the planner opens on that week', !!p && (await until(async () => /Dentist/.test(await text(p))))); await p.js(`document.querySelector('[aria-label="Close"]').click()`).catch(() => {});
  for (const edge of ['left', 'right', 'top']) { await set({ dock: { edge } }); await sleep(900); const d = (await surfaces()).dock; await d.press('[data-clock]'); const r = await until(() => d.js(`(()=>{const e=document.querySelector('[aria-label="Calendar"]');if(!e)return null;const r=e.getBoundingClientRect();return [r.left,r.top,r.right,r.bottom,innerWidth,innerHeight]})()`)); ok(`it fits with the dock on the ${edge}`, r && r[0] >= 0 && r[1] >= 0 && r[2] <= r[4] && r[3] <= r[5], String(r)); await sleep(400); await d.shot(`${out}/month-${edge}.png`); await d.click(r[4] / 2, r[5] - 3); d.close(); }
  await set({ dock: { edge: 'bottom' } }); await sleep(900); ok('without errors', !dock.logs.length, JSON.stringify(dock.logs).slice(0, 400));
});
await sect('find', async () => {
  const board = await put('board', { name: 'Kitchen ideas' }); await put('task', { text: 'Buy oat milk', done: false });
  const w = await settings('general'); const box = '[aria-label="Search everything"]';
  const ask = async (q) => { await w.js(`(()=>{const i=document.querySelector('${box}');i.focus();i.select()})()`); await w.type(q); await sleep(450); return w.js(`[...document.querySelectorAll('[role=option]')].map(o=>o.innerText.replace(/\\n/g,' | '))`); };
  await w.click(600, 700); await w.key('d', 'KeyD', 68); ok('typing anywhere starts a search', await until(() => w.js(`document.activeElement?.ariaLabel==='Search everything'`)));
  let r = await ask('icon size'); ok('a setting is found', r[0]?.startsWith('Icon size'), r.join('\n')); await w.shot(`${out}/find.png`, false);
  await w.key('Enter', 'Enter', 13); ok('and Enter goes to it and shows where', await until(() => w.js(`(()=>{const e=document.querySelector('[data-line="Icon size"].found');if(!e)return false;const r=e.getBoundingClientRect();return r.top>0&&r.bottom<innerHeight})()`))); await sleep(200); await w.shot(`${out}/found.png`, false);
  const was = (await invoke('settings_get')).desktop.effects; r = await ask('desktop effects'); await w.press('[role=listbox] [role=switch][aria-label="Desktop effects"]'); ok('a switch works from the results', await until(async () => (await invoke('settings_get')).desktop.effects === !was)); await set({ desktop: { effects: was } });
  const theme = (await invoke('settings_get')).theme; r = await ask('violet hour'); ok('looks are found', r.some((x) => /^Violet Hour \| (Use this look|In use)/i.test(x)), r.join('\n'));
  r = await ask('rain'); ok('wallpapers, looks and effects together', r.length > 3, r.join('\n')); await w.shot(`${out}/rain.png`, false);
  r = await ask('18% of 240'); ok('sums', /^43[.,]2/.test(r[0]), r[0]);
  r = await ask('wallpapper'); ok('a slip is forgiven', r.length > 2, r.join('\n'));
  r = await ask('notepad'); ok('installed apps', r.some((x) => /^Notepad/i.test(x)), r.join('\n')); await invoke('held_back'); await w.press(`([...document.querySelectorAll('[role=option]')].find(o=>/^Notepad/i.test(o.innerText)))`); ok('are opened', await until(async () => (await invoke('held_back')).some((h) => /^open .*notepad/i.test(h))));
  r = await ask('bluetooth'); ok('Windows settings', r.some((x) => /^Bluetooth/.test(x)), r.join('\n'));
  r = await ask('oat milk'); ok('my tasks', r[0]?.startsWith('Buy oat milk'), r.join('\n'));
  r = await ask('kitchen'); ok('my boards', r[0]?.startsWith('Kitchen ideas'), r.join('\n'));
  r = await ask('tea in 5 min'); ok('reminders are offered', /^Remind me: tea/.test(r[0]), r[0]); await w.key('Enter', 'Enter', 13); const made1 = await until(async () => (await invoke('records_list', { kind: 'plan' })).find((p) => p.text === 'tea' && p.remindAt)); ok('and made', !!made1); if (made1) await invoke('record_delete', { kind: 'plan', id: made1.id });
  r = await ask('timer 10'); ok('timers are offered', /^Start a timer for 10 minutes/.test(r[0]), r[0]); await w.key('Enter', 'Enter', 13); ok('and started', await until(async () => (await invoke('focus_get'))?.total_ms === 600000)); await invoke('focus_reset');
  r = await ask('zzzqqq'); ok('with nothing found, the web is still offered', r.length >= 1 && /Search the web/.test(r.at(-1)), r.join('\n'));
  await w.key('Escape', 'Escape', 27); ok('Escape closes it', !(await w.at('[role=listbox]')));
  ok('the look was left alone', (await invoke('settings_get')).theme === theme); ok('without errors', !w.logs.length, JSON.stringify(w.logs).slice(0, 400)); w.close();
});
await sect('backup', async () => {
  const w = await settings('general'); await until(() => w.js(`!!document.querySelector('[data-line="Backups"]')`)); await w.js(`document.querySelector('[data-line="Backups"]').scrollIntoView({block:'center'})`);
  const list = async () => (await invoke('backup_state')).copies; const n = (await list()).length;
  const id = await put('task', { text: 'Keep me', done: false }); await set({ dock: { gap: 13 } }); await sleep(200);
  const t0 = Date.now(); await w.press(`([...document.querySelectorAll('button')].find(b=>b.innerText==='Back up now'))`); const c = await until(async () => { const l = await list(); return l[0]?.why === 'manual' && l[0].at * 1000 > t0 - 3000 && l[0]; }); ok('a backup is made', !!c, JSON.stringify(await list()));
  const { folder } = await invoke('backup_state'); ok('beside the data, not inside it', /\.dev\.backups$/.test(folder) && existsSync(`${folder}/${c.id}`), folder); ok('nothing half-made is left', !readdirSync(folder).some((f) => f.endsWith('.part')));
  ok('the page lists it', await until(async () => /Last backup: /.test(await text(w)) && /Made by you/.test(await text(w)))); await w.shot(`${out}/backups.png`, false);
  await invoke('record_delete', { kind: 'task', id }); await set({ dock: { gap: 4 } }); await sleep(300);
  const row = `([...document.querySelectorAll('[data-line="Backups"] button')].find(b=>/Restore|Click again/.test(b.innerText)))`; await w.press(row); await sleep(150); ok('restoring asks first', (await invoke('settings_get')).dock.gap === 4 && /Click again to restore/.test(await text(w))); await w.press(row);
  ok('restoring brings settings back', await until(async () => (await invoke('settings_get')).dock.gap === 13)); ok('and what was deleted', (await invoke('records_list', { kind: 'task' })).some((t) => t.id === id)); ok('and keeps what was there before', (await list()).some((x) => x.why === 'before' && x.at * 1000 > t0 - 3000));
  ok('the page says so', await until(async () => /Everything is back/.test(await text(w)))); await invoke('held_back'); await w.press(`([...document.querySelectorAll('button')].find(b=>b.innerText==='Open folder'))`); ok('its folder can be opened', await until(async () => (await invoke('held_back')).includes('open backups')));
  let threw = false; await invoke('backup_restore', { id: '..\\\\aura.db' }).catch(() => (threw = true)); ok('only its own files can be restored', threw); ok('without errors', !w.logs.length, JSON.stringify(w.logs).slice(0, 400)); w.close();
});
await sect('speed', async () => {
  const w = await settings('performance'); const btn = (t) => `([...document.querySelectorAll('button')].find(b=>b.innerText==='${t}'))`; await until(() => w.at(btn('Check now')));
  await w.press(btn('Check now')); ok('it says it is measuring', await until(async () => /Measuring/.test(await text(w)))); ok('and shows the result', await until(async () => /Processor[\s\S]*Graphics card[\s\S]*Memory/.test(await text(w)), 25000), (await text(w)).slice(0, 400)); await sleep(300);
  await w.js(`document.querySelector('[data-line="Speed check"]').scrollIntoView({block:'center'})`); await sleep(300); await w.shot(`${out}/speed.png`, false); console.log((await text(w)).match(/Speed check[\s\S]*?Power plan/)?.[0].replace(/\n+/g, ' / '));
  const before = (await invoke('settings_get')).performance; if (await w.at(btn('Use this'))) { await w.press(btn('Use this')); ok('a suggestion can be used', await until(async () => JSON.stringify(await invoke('settings_get')) !== JSON.stringify({ ...keep, performance: before }))); await w.press(`([...document.querySelectorAll('button')].find(b=>/Undo/.test(b.innerText)))`); ok('and undone', await until(async () => JSON.stringify((await invoke('settings_get')).performance) === JSON.stringify(before))); }
  ok('without errors', !w.logs.length, JSON.stringify(w.logs).slice(0, 400)); await w.js(`document.querySelector('[aria-label="Close"]').click()`).catch(() => {});
});
for (const [kind, id] of made) await invoke('record_delete', { kind, id }).catch(() => {});
for (const [kind, id] of logs) await invoke('log_remove', { kind, id }).catch(() => {});
await set({ general: keep.general, dock: keep.dock, companion: keep.companion, desktop: keep.desktop, performance: keep.performance });
console.log(fail ? `${fail} failed` : 'all passed'); process.exit(0);
