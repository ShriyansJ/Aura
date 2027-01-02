// The dock and the cat around a really maximised window, feeding, and every tab of the notch. Usage: node live8.mjs <picture dir> [section]
import { spawn, spawnSync } from 'node:child_process';
import { surfaces, sleep } from './cdp.mjs';
const [out, only] = process.argv.slice(2);
const { desktop, dock, notch, companion } = await surfaces();
let fail = 0;
const ok = (n, g, x = '') => { if (!g) fail++; console.log(g ? 'ok  ' : 'FAIL', n, g ? '' : x); };
const sect = async (n, f) => { if (only && only !== n) return; try { await f(); } catch (e) { ok(n + ' threw', false, e.message.slice(0, 300)); } };
const invoke = (c, a = {}) => desktop.js(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(c)}, ${JSON.stringify(a)})`);
const set = (patch) => invoke('settings_patch', { patch });
const until = async (f, ms = 4000) => { const t = Date.now(); let v; while (Date.now() - t < ms) { v = await f(); if (v) return v; await sleep(60); } return v; };
// A call would keep the notch open over a maximised window, as it should.
await set({ discord: { enabled: false }, notifications: { enabled: false } });
const text = (p) => p.js('document.body.innerText');

await sect('maximised', async () => {
  await set({ dock: { hideMaximised: true, autoHide: false, edge: 'bottom' }, notch: { idle: 'capsule' }, companion: { enabled: true, pos: null, wander: false } });
  await dock.mouse('mouseMoved', 2, 2); await sleep(600);
  const gone = () => dock.js(`getComputedStyle(document.querySelector('.glass')).opacity==='0'`);
  const spot = async () => (await companion.js(`window.__TAURI_INTERNALS__.invoke('companion_spot')`)).y;
  const line = () => notch.js(`document.querySelector('.notch').offsetHeight`);
  const plain = () => notch.js(`(()=>{const c=getComputedStyle(document.querySelector('.notch'));return [c.backgroundColor,c.boxShadow].join(' ')})()`);
  ok('the notch is black with no shadow', (await plain()) === 'rgb(0, 0, 0) none', await plain());
  ok('the dock is there to begin with', !(await gone())); const sat = await spot(), pill = await line();
  await invoke('settings_open', { page: 'companion' });
  const win = await until(async () => (await surfaces()).settings, 9000); await sleep(900);
  const toggle = () => win.js(`window.__TAURI_INTERNALS__.invoke('plugin:window|toggle_maximize')`);
  ok('an ordinary window leaves it alone', !(await gone()));
  await toggle();
  ok('maximising is noticed', await until(async () => (await invoke('shell_state')).covered.length === 1)); ok('the dock slides away', await until(gone));
  ok('and the cat hops down to the edge', await until(async () => (await spot()) > sat + 40), [sat, await spot()]); ok('the notch thins out', pill > 20 && (await until(async () => (await line()) < 6)), [pill, await line()]);
  ok('and stays black as a line', (await plain()) === 'rgb(0, 0, 0) none', await plain());
  await win.shot(`${out}/cat-page.png`, false);
  const H = await dock.js('innerHeight');
  await dock.mouse('mouseMoved', 960, H - 1); ok('the pointer at the bottom edge brings it back', await until(async () => !(await gone()))); await sleep(500); await dock.shot(`${out}/dock-back.png`);
  await sleep(900); ok('and it stays while the pointer is on it', !(await gone()));
  await dock.mouse('mouseMoved', 2, 2); await dock.js(`document.querySelector('.h-full').dispatchEvent(new PointerEvent('pointerout',{bubbles:true,relatedTarget:document.documentElement}))`);
  ok('then goes again', await until(gone));
  await set({ dock: { hideMaximised: false } }); ok('the setting keeps it in place', await until(async () => !(await gone()))); await set({ dock: { hideMaximised: true } }); await until(gone);
  await toggle(); ok('back to normal, the dock returns', await until(async () => !(await gone()))); ok('and the cat hops back up', await until(async () => Math.abs((await spot()) - sat) < 4), [sat, await spot()]);
  await win.js(`window.__TAURI_INTERNALS__.invoke('plugin:window|close')`).catch(() => {});
});

// The same with a window that belongs to another program, which is noticed in a different way.
await sect('program', async () => {
  await set({ dock: { hideMaximised: true, autoHide: false, edge: 'bottom' } }); await dock.mouse('mouseMoved', 2, 2);
  const gone = () => dock.js(`getComputedStyle(document.querySelector('.glass')).opacity==='0'`);
  const covered = async () => (await invoke('shell_state')).covered.length;
  ok('nothing covers the desktop yet', await until(async () => !(await covered()) && !(await gone())));
  const cmd = `powershell -NoProfile -ExecutionPolicy Bypass -File "${process.cwd()}\\tools\\test\\other.ps1"`;
  spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'tools/test/hidden.ps1', '-Command', cmd], { stdio: 'ignore' });
  ok('maximising another program hides the dock', await until(async () => (await covered()) === 1 && (await gone()), 15000));
  await dock.mouse('mouseMoved', 960, (await dock.js('innerHeight')) - 1); ok('the bottom edge brings it back', await until(async () => !(await gone())));
  await dock.mouse('mouseMoved', 2, 2); await dock.js(`document.querySelector('.h-full').dispatchEvent(new PointerEvent('pointerout',{bubbles:true,relatedTarget:document.documentElement}))`); await until(gone);
  ok('a smaller window lets it return', await until(async () => !(await covered()) && !(await gone()), 9000));
});

await sect('notch', async () => {
  const errors = notch.logs.length;
  await notch.mouse('mouseMoved', 480, 3); await until(() => notch.js(`document.querySelectorAll('[role=tab]').length`)); await sleep(800); // The tabs move until it has opened.
  const names = await notch.js(`[...document.querySelectorAll('[role=tab]')].map(t=>t.ariaLabel)`);
  ok('the tabs are all there', ['Music', 'Sound', 'Focus timer', 'Today', 'Clipboard', 'File shelf', 'More'].every((n) => names.includes(n)), names);
  for (const n of names) { await notch.press(`[role=tab][aria-label="${n}"]`); await sleep(750); ok(`${n} fits`, await notch.js(`(()=>{const g=document.querySelector('.notch').getBoundingClientRect();return document.querySelector('[role=tabpanel]').ariaLabel===${JSON.stringify(n)}&&[...document.querySelectorAll('.notch button')].every(b=>{const r=b.getBoundingClientRect();return r.left>=g.left&&r.right<=g.right})&&document.querySelector('[role=tabpanel]').getBoundingClientRect().bottom<=g.bottom})()`), await notch.js(`(()=>{const g=document.querySelector('.notch').getBoundingClientRect(),p=document.querySelector('[role=tabpanel]');return JSON.stringify([p.ariaLabel,p.getBoundingClientRect().bottom,g.bottom,g.left,g.right])})()`)); }
  // A run that stopped halfway leaves its task behind.
  for (const t of await invoke('records_list', { kind: 'task' })) if (t.text === 'Call the vet') await invoke('record_delete', { kind: 'task', id: t.id });
  const id = await desktop.js('crypto.randomUUID()'); await invoke('record_put', { kind: 'task', id, data: { text: 'Call the vet', done: false } });
  await notch.press('[role=tab][aria-label="Today"]'); ok('a task is listed', await until(async () => /Call the vet/.test(await text(notch))));
  await notch.press(`([...document.querySelectorAll('[role=tabpanel] [role=checkbox]')].find(b=>/Call the vet/.test(b.innerText)))`); ok('and can be ticked off', await until(async () => (await invoke('records_list', { kind: 'task' })).find((t) => t.id === id)?.done)); await invoke('record_delete', { kind: 'task', id });
  await notch.press('[role=tab][aria-label="Focus timer"]'); await sleep(400); await notch.press('[aria-label^="Start Focus"]'); ok('a session starts', await until(async () => (await invoke('focus_get'))?.mode === 'work')); await until(() => notch.at('[aria-label="End session"]')); await notch.press('[aria-label="End session"]'); ok('and ends', await until(async () => !(await invoke('focus_get'))));
  const look = (await invoke('settings_get')).theme; await notch.press('[role=tab][aria-label="More"]'); await sleep(400);
  await notch.press('[aria-label="Another of the 18 looks"]'); ok('New look changes the look', await until(async () => (await invoke('settings_get')).theme !== look)); await set({ theme: look });
  await sleep(300); await notch.press('[aria-label="Feed cat"]'); const tray = await until(async () => { const w = (await surfaces()).meal; return w && (await w.js(`!!document.querySelector('[data-food]')`)) ? w : null; }); await sleep(400); await tray.press('[data-food="kibble"]'); const anim = () => companion.js(`document.querySelector('[data-cat]').dataset.cat`);
  ok('Feed cat gets it eating', await until(async () => /sniff|eat/.test(await anim()), 9000), await anim()); await sleep(400); await companion.shot(`${out}/eat.png`); ok('and it says thank you', await until(async () => /Thank you/.test(await text(companion)), 13000));
  await notch.mouse('mouseMoved', 5, 270); ok('it closes again', await until(() => notch.js(`document.querySelector('.notch').dataset.open==='false'`)));
  ok('without errors', notch.logs.length === errors && !companion.logs.length, [notch.logs, companion.logs]);
});
await sect('looks', async () => {
  const keep = await invoke('settings_get'), rows = await invoke('records_list', { kind: 'widget' });
  for (const r of rows) await invoke('record_delete', { kind: 'widget', id: r.id });
  await set({ cursor: { style: null }, desktop: { enabled: true, effects: true, effect: null }, dock: { enabled: true, iconSize: 38 }, general: { reducedMotion: false }, theme: 'violet-hour', material: { kind: null } }); await invoke('held_back');
  await invoke('settings_open', { page: 'themes' }); const win = await until(async () => (await surfaces()).settings, 9000); await sleep(900);
  const now = async (f) => until(async () => f(await invoke('settings_get')), 2500);
  const press = (row, name) => win.press(`([...document.querySelectorAll('[aria-label="${row}"] button')].find(b=>(b.ariaLabel||b.innerText.trim())==='${name}'))`);
  ok('18 looks and 26 or more wallpapers', await until(() => win.js(`document.querySelectorAll('[aria-label="Looks"] button').length===18&&document.querySelectorAll('.aspect-video').length>=26`)));
  await press('Dock size', 'Large'); ok('dock size', await now((s) => s.dock.iconSize === 48)); ok('reaches the dock', await until(async () => (await dock.js(`Math.min(...[...document.querySelectorAll('[data-icon]')].map(e=>e.offsetWidth))`)) === 48)); await press('Dock size', 'Medium');
  const edges = new Set();
  for (const [n, id] of [['Glass', 'frosted'], ['Crystal', 'clear'], ['Midnight', 'dark'], ['Metal', 'metallic'], ['Champagne', 'champagne'], ['Pearl', 'pearl'], ['Blush', 'blush'], ['Aurora', 'aurora'], ['Neon', 'neon']]) {
    await press('Material', n); ok(`${n} is chosen and reaches the desktop`, await now((s) => s.material.kind === id) && await until(() => desktop.js(`document.documentElement.dataset.material==='${id}'`)));
    edges.add(await desktop.js(`['--tint','--g-edge','--g-wash','--g-glow','--g-opacity'].map(v=>getComputedStyle(document.documentElement).getPropertyValue(v)).join('|')`));
  }
  ok('all nine differ', edges.size === 9, edges.size); ok('the window itself stays dark', await win.js(`getComputedStyle(document.querySelector('.frame-tint').parentElement).getPropertyValue('--tint').split(' ').every(v=>v<70)`));
  const of = async (k) => (await invoke('records_list', { kind: 'widget' })).filter((r) => r.kind === k);
  for (const [n, k] of [['Clock', 'clock'], ['Music', 'music'], ['Today', 'tasks'], ['Board', 'photos']]) { await press('On your desktop', n); ok(`${n} is added`, await until(async () => (await of(k)).length === 1 && !(await of(k))[0].hidden)); }
  const [b] = await of('photos'); const { id, ...data } = b; await invoke('record_put', { kind: 'widget', id, data: { ...data, config: { style: 'board', images: [await invoke('wallpaper_thumb', { id: 'deep-space' })] } } }); await sleep(300);
  await press('On your desktop', 'Board'); ok('taking a board away only hides it', await until(async () => (await of('photos'))[0]?.hidden === true)); await press('On your desktop', 'Board'); ok('and it returns with its pictures', await until(async () => { const r = (await of('photos'))[0]; return !r.hidden && r.config.images.length === 1; }));
  await press('On your desktop', 'Dock'); ok('the dock can go', await now((s) => !s.dock.enabled)); await press('On your desktop', 'Dock'); ok('and come back', await now((s) => s.dock.enabled));
  await invoke('held_back'); await press('Cursor', 'Cherry'); ok('a pointer colour is asked of Windows', await until(async () => (await invoke('held_back')).includes('cursor cherry')));
  await press('Cursor', 'Make your own'); ok('your own colours', await now((s) => s.cursor.style === 'own') && await until(() => win.js(`document.querySelectorAll('[aria-label="Cursor"] input[type=color]').length===2`))); await win.shot(`${out}/looks-cursor.png`, false);
  await press('Cursor', 'Yours'); ok('the Windows pointer comes back', await now((s) => s.cursor.style === null) && await until(async () => (await invoke('held_back')).includes('cursor back')));
  for (const [n, e] of [['Rain', 'rain'], ['Snow', 'snow'], ['Calm', 'dust']]) { await press('Wallpapers', n); ok(`${n} moves`, await now((s) => s.desktop.effect === e && s.desktop.effects)); }
  await press('Wallpapers', 'Still'); ok('Still stops it', await now((s) => !s.desktop.effects));
  await win.press('([...document.querySelectorAll(\'[aria-label="Looks"] button\')].find(b=>b.innerText.trim()==="Neon Rain"))'); ok('a look changes everything', await now((s) => s.theme === 'neon-rain' && s.material.kind === null && s.desktop.effect === null));
  ok('nothing spills sideways', await win.js(`document.querySelector('main').scrollLeft===0&&[...document.querySelectorAll('main h1,main [role=radiogroup],main [role=group]:not([aria-label=Looks])')].every(e=>{const r=e.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth})`));
  for (const w of ['Wallpaper options', 'Fine-tune the glass', 'Details']) { await until(() => win.js(`document.querySelectorAll('.aspect-video').length>=26`)); await sleep(200); // The grid pushes these down as it loads.
    await win.js(`[...document.querySelectorAll('.panel > div')].at(-1).scrollIntoView({block:'center'})`); await win.press(`([...document.querySelectorAll('.panel > div')].find(d=>d.innerText.includes(${JSON.stringify(w)})).querySelector('button'))`); ok(`${w} opens`, await until(() => win.js(`!document.querySelector('[aria-label="Looks"][role=group]')`))); await win.press(`([...document.querySelectorAll('main header [role=tab]')][0])`); await until(() => win.js(`!!document.querySelector('[aria-label="Looks"][role=group]')`)); }
  ok('without errors', !win.logs.length, win.logs); await win.js(`window.__TAURI_INTERNALS__.invoke('plugin:window|close')`).catch(() => {});
  for (const r of await invoke('records_list', { kind: 'widget' })) await invoke('record_delete', { kind: 'widget', id: r.id });
  for (const { id, ...data } of rows) await invoke('record_put', { kind: 'widget', id, data });
  await set({ cursor: keep.cursor, desktop: keep.desktop, dock: { iconSize: keep.dock.iconSize, enabled: keep.dock.enabled }, general: { reducedMotion: keep.general.reducedMotion }, theme: keep.theme, material: keep.material });
});

await sect('card', async () => {
  const shown = () => notch.js(`/wait what/.test(document.querySelector('.notch').innerText)`);
  await set({ notifications: { enabled: true, place: 'notch', seconds: 20 } }); await sleep(1500);
  const toast = (...a) => spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'tools/test/toast.ps1', '-App', 'Aura.Test.Mail', '-Name', 'Mail Test', ...a]);
  toast('-Title', 'mia', '-Body', 'wait what is that?', '-Tag', 'm8'); ok('a message shows in the notch', await until(shown, 8000));
await set({ notifications: { enabled: false } }); ok('and leaves when notifications are switched off', await until(async () => !(await shown()), 2500));
  await set({ notifications: { enabled: true } }); await sleep(1500); toast('-Title', 'mia', '-Body', 'wait what is that again?', '-Tag', 'm9'); ok('the next one shows', await until(shown, 8000));
  await set({ notifications: { place: 'corner' } }); ok('and leaves when they move to the corner', await until(async () => !(await shown()), 2500));
  await set({ notifications: { enabled: false, seconds: 6 } }); toast('-Clean');
});
await sect('game', async () => {
  const shell = (on) => desktop.js(`window.__TAURI_INTERNALS__.invoke('plugin:event|emit',{event:'shell:state',payload:{fullscreen:${on ? 'window.__AURA__.monitor.id' : 'null'},covered:${on ? '[window.__AURA__.monitor.id]' : '[]'}}})`);
  const drawn = () => notch.js(`(()=>{const e=document.querySelector('.notch');return !!e&&e.getBoundingClientRect().width>0&&getComputedStyle(e).opacity!=='0'})()`);
  await set({ notch: { showMusic: false, showFocus: false, showDiscord: false } });
  ok('the notch is there on the desktop', await until(drawn, 3000));
  await shell(true); ok('and gone in a game', await until(async () => !(await drawn()), 2500));
  await set({ gaming: { notch: 'compact' } }); await sleep(800); ok('the small one draws nothing when it has nothing to show', !(await drawn()));
  await set({ notch: { showFocus: true } }); await invoke('focus_start', { mode: 'work', minutes: 20, day: '2027-01-01', label: '' });
  ok('but shows a running timer', await until(drawn, 3000) && (await notch.js(`document.querySelector('.notch').getBoundingClientRect().width`)) > 50);
  await invoke('focus_reset'); ok('and goes when that ends', await until(async () => !(await drawn()), 2500));
  await set({ gaming: { notch: 'hide' } }); await shell(false); ok('it is back after the game', await until(drawn, 3000));
  await set({ notch: { showMusic: true, showDiscord: true } });
});
console.log(fail ? `${fail} failed` : 'all passed'); process.exit(0);
