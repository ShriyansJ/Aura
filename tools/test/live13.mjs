// Feeding the cat by hand, and gravity. Usage: node live13.mjs <dir> [feed|gravity|float|dock]
import { writeFileSync } from 'node:fs';
import { surfaces, sleep } from './cdp.mjs';
const [out, only] = process.argv.slice(2);
const s = await surfaces(); const { desktop, dock, notch, companion } = s;
let fail = 0;
const ok = (n, g, x = '') => { if (!g) fail++; console.log(g ? 'ok  ' : 'FAIL', n, g ? '' : x); };
const invoke = (c, a = {}, w = desktop) => w.js(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(c)}, ${JSON.stringify(a)})`);
const set = (patch) => invoke('settings_patch', { patch });
const until = async (f, ms = 6000) => { const t = Date.now(); let v; while (Date.now() - t < ms) { v = await f(); if (v) return v; await sleep(50); } return v; };
const sect = async (n, f) => { if (only && only !== n) return; const t = Date.now(); try { await f(); } catch (e) { ok(`${n} threw`, false, e.stack.slice(0, 400)); } console.log(`-- ${n} ${((Date.now() - t) / 1000).toFixed(1)}s`); };
const text = (w) => w.js('document.body.innerText');
const today = await desktop.js(`(()=>{const d=new Date(),p=n=>String(n).padStart(2,'0');return d.getFullYear()+'-'+p(d.getMonth()+1)+'-'+p(d.getDate())})()`);
const keep = await invoke('settings_get'); const logs = [];
await set({ general: { hideTaskbar: false }, dock: { edge: 'bottom', hideMaximised: true, autoHide: false, enabled: true }, companion: { enabled: true, gravity: true, wander: false, pos: null, followCursor: false, speech: true, size: 3, naps: false } });
const m = (await invoke('monitors_list'))[0]; const reset = () => set({ monitors: { [m.key]: { companion: null } } }); await reset(); await sleep(500); const [wx, wy, ww, wh] = m.work; const floor = wy + wh;
/** The cat's middle and feet. */
const cat = async () => { const p = await invoke('companion_spot', {}, companion); return { x: p.x + 130 * m.scale, y: p.y + 290 * m.scale, dock: p.dock }; };
const at = (y) => until(async () => { const c = await cat(); return Math.abs(c.y - y) <= 3 && c; }, 5000);
const anim = () => companion.js(`document.querySelector('[data-cat]').dataset.cat`);
const cfg = (await invoke('settings_get')).dock; const level = floor - Math.round((cfg.iconSize + cfg.padding * 2 + cfg.margin - 2) * m.scale);
const carry = (dx, dy) => companion.js(`(()=>{const e=document.querySelector('[role=button]');const o=(t,x,y)=>e.dispatchEvent(new PointerEvent(t,{bubbles:true,button:0,pointerId:1,screenX:x,screenY:y}));e.setPointerCapture=()=>{};o('pointerdown',500,500);for(let i=1;i<=10;i++)o('pointermove',500+${dx}*i/10,500+${dy}*i/10)})()`);
const letGo = () => companion.js(`document.querySelector('[role=button]').dispatchEvent(new PointerEvent('pointerup',{bubbles:true,button:0,pointerId:1}))`);
const meal = (ms = 6000) => until(async () => { const w = (await surfaces()).meal; return w && (await w.js(`!!document.querySelector('[data-food]')`)) ? w : null; }, ms);
const open = async () => (await surfaces()).meal; // Is it there?

await sect('gravity', async () => {
  const c = await at(level); ok('it starts on the dock', !!c && c.x > c.dock[0] && c.x < c.dock[1], JSON.stringify([await cat(), level]));
  await carry(0, -400); await sleep(250); const up = await cat(); ok('it can be picked up', up.y < level - 380 && (await anim()) === 'held', JSON.stringify(up));
  await sleep(1300); ok('and hangs while it is held', Math.abs((await cat()).y - up.y) < 3);
  await letGo(); const ys = []; const t = Date.now(); while (Date.now() - t < 1600) { ys.push((await cat()).y); await sleep(12); }
  ok('let go above the dock it lands on it', Math.abs(ys.at(-1) - level) <= 3, ys.at(-1)); ok('with a small bounce', (() => { const i = ys.findIndex((y) => Math.abs(y - level) < 8); return i > 0 && Math.min(...ys.slice(i)) < level - 5; })(), ys.join());
  ok('and never through it', Math.max(...ys) <= level + 2, Math.max(...ys));
  const away = c.dock[0] - wx - 260 - (await cat()).x; await carry(Math.round(away / m.scale), -500); await sleep(200); await letGo(); ok('beside the dock it lands on the floor', !!(await at(floor)), JSON.stringify(await cat())); await sleep(900);
  const pos = Object.values((await invoke('settings_get')).monitors)[0]?.companion?.pos; ok('its place is kept, without a height', pos && pos.y === 1 && pos.up === false, JSON.stringify(pos)); const before = await cat();
  await invoke('surfaces_reconcile'); await sleep(900); ok('and it is still there after a restart of its window', Math.abs((await cat()).x - before.x) < 4 && Math.abs((await cat()).y - floor) <= 3, JSON.stringify([before, await cat()]));
  await set({ monitors: { [m.key]: { companion: { pos: { x: 0.1, y: 0.2, up: null } } } } }); ok('a cat left in the air by an older version comes down', !!(await at(floor)), JSON.stringify(await cat()));
  // Walking about never leaves the ground.
  await reset(); ok('put back, it is on the dock', !!(await at(level)));
  await set({ dock: { enabled: false } }); ok('without a dock it stands on the floor', !!(await at(floor))); await set({ dock: { enabled: true } }); ok('and hops back up when it returns', !!(await at(level)), JSON.stringify(await cat()));
  await set({ companion: { wander: true, frequency: 1 } }); const edges = (await cat()).dock; const bad = []; const t1 = Date.now(); while (Date.now() - t1 < 14000) { const c = await cat(); const walking = (await anim()) === 'walk'; if (walking && Math.min(Math.abs(c.y - level), Math.abs(c.y - floor)) > 4) bad.push([c.x, c.y]); if (walking && Math.abs(c.y - level) < 4 && (c.x < edges[0] - 6 || c.x > edges[1] + 6)) bad.push([c.x, c.y]); await sleep(40); } ok('walking about it stays on the ground', !bad.length, JSON.stringify(bad.slice(0, 4))); await set({ companion: { wander: false } });
});

await sect('feed', async () => {
  await reset(); await at(level); await sleep(600);
  const start = await cat(); const meals = async () => (await invoke('bond_days')).find((d) => d.day === today)?.meals ?? 0; const before = await meals();
  await notch.mouse('mouseMoved', await notch.js('innerWidth/2'), 3); await sleep(900); await notch.press('[role=tab][aria-label="More"]'); await sleep(300); const t0 = Date.now(); await notch.press('[aria-label="Feed cat"]');
  const w = await meal(); ok('Feed cat brings out the food', !!w); console.log(`   after ${Date.now() - t0} ms`); await notch.mouse('mouseMoved', 5, 400);
  ok('the cat notices', await until(async () => /Food\?/.test(await text(companion)))); ok('and sits up', await until(async () => (await anim()) === 'sit'), await anim());
  const foods = await w.js(`[...document.querySelectorAll('[data-food]')].map(b=>[b.dataset.food,b.disabled])`); ok('all five foods are shown', foods.length === 5 && !foods[0][1], JSON.stringify(foods)); ok('the cake has to be earned', foods.find((f) => f[0] === 'cake')[1]);
  ok('nothing is cut off', await w.js(`[...document.querySelectorAll('[data-food] span')].every(e=>e.scrollWidth<=e.clientWidth+1)`)); await sleep(500); await w.shot(`${out}/feed-tray.png`); await companion.shot(`${out}/feed-wait.png`);
  // Drag: held, carried, let go.
  const from = await w.at('[data-food="kibble"]'); const H = await w.js('innerHeight'); const x = (start.dock[0] - wx) / m.scale - 330;
  await w.mouse('mouseMoved', from[0], from[1]); await w.mouse('mousePressed', from[0], from[1], { button: 'left', clickCount: 1 });
  for (let i = 1; i <= 12; i++) { await w.mouse('mouseMoved', from[0] + ((x - from[0]) * i) / 12, from[1] + ((H - 260 - from[1]) * i) / 12, { button: 'left', buttons: 1 }); await sleep(16); }
  const held = await w.js(`(()=>{const r=document.querySelector('[data-bowl]').getBoundingClientRect();return [r.left+r.width/2,r.bottom]})()`); ok('the bowl follows the pointer', Math.abs(held[0] - x) < 12 && Math.abs(held[1] - (H - 260)) < 40, JSON.stringify(held)); ok('with a mark where it will land', !!(await w.at('[data-landing]'))); await w.shot(`${out}/feed-drag.png`);
  await w.mouse('mouseReleased', x, H - 260, { button: 'left', clickCount: 1 });
  const bowl = async () => w.js(`(()=>{const r=document.querySelector('[data-bowl]')?.getBoundingClientRect();return r&&[r.left,r.bottom,r.width]})()`).catch(() => null);
  ok('it falls to the floor', await until(async () => { const b = await bowl(); return b && Math.abs(b[1] - H - 3) < 2; }, 3000), JSON.stringify([await bowl(), H])); const b = await bowl();
  const seen = []; const path = []; const t = Date.now(); let shots = 0;
  while (Date.now() - t < 26000) { const [a, c, thing] = [await anim(), await cat(), await companion.js(`document.querySelector('[data-thing]')?.dataset.thing??''`)]; path.push([Math.round(c.x), Math.round(c.y)]); if (seen.at(-1) !== a) { seen.push(a); if (a === 'eat') { await companion.shot(`${out}/feed-eat.png`); writeFileSync(`${out}/feed-where.json`, JSON.stringify(c)); ok('it eats beside the bowl, on the floor', Math.abs(c.y - floor) <= 3 && Math.abs((c.x - wx) / m.scale - (b[0] + 17 * 3)) < 3 && thing === 'kibble', JSON.stringify([c, b, thing])); } } if (a === 'pet' && seen.includes('eat')) break; await sleep(40); }
  ok('it is pleased, hops down, walks over, sniffs, eats, licks and washes', ['celebrate', 'walk', 'held', 'sniff', 'eat', 'lick', 'groom', 'pet'].every((a) => seen.includes(a)) && seen.indexOf('held') < seen.indexOf('sniff'), seen.join());
  // Anywhere away from the edge of the dock it is on the dock or on the floor.
  const edge = start.dock[0]; const air = path.filter(([px, py]) => Math.abs(px - edge) > 60 && Math.abs(py - (px > edge ? level : floor)) > 3); ok('it never walks through the air', !air.length, JSON.stringify(air.slice(0, 5)));
  ok('it says thank you', await until(async () => /Thank you/.test(await text(companion)))); ok('the meal counts once', await until(async () => (await meals()) === before + 1)); ok('the food is put away', await until(async () => !(await open())));
  ok('then it goes back up', !!(await until(async () => { const c = await cat(); return Math.abs(c.y - level) <= 3 && Math.abs(c.x - start.x) < 8; }, 9000)), JSON.stringify([await cat(), start]));
  // Changing your mind.
  await companion.press('[role=button]', 'right'); const w2 = await meal(); ok('a right-click brings out the food too', !!w2); const f = await w2.at('[data-food="kibble"]');
  await w2.mouse('mousePressed', f[0], f[1], { button: 'left', clickCount: 1 }); await w2.mouse('mouseMoved', f[0] + 30, f[1] + 5, { button: 'left', buttons: 1 }); await w2.mouse('mouseMoved', f[0] + 20, f[1], { button: 'left', buttons: 1 }); await w2.mouse('mouseReleased', f[0] + 20, f[1], { button: 'left', clickCount: 1 }); await sleep(300);
  ok('a bowl put back on the tray stays there', await w2.js(`!document.querySelector('[data-bowl]')&&!!document.querySelector('[data-food]')`)); const cake = await w2.at('[data-food="cake"]'); await w2.click(cake[0], cake[1]); await sleep(300); ok('locked food cannot be taken', await w2.js(`!document.querySelector('[data-bowl]')`));
  await w2.press('[aria-label="Close"]'); ok('it can be closed', await until(async () => !(await open()))); ok('nothing was eaten', (await meals()) === before + 1);
  // A plain click, and a cat that is picked up on its way.
  await companion.press('[role=button]', 'right'); const w3 = await meal(); ok('and again', !!w3); await sleep(400); await w3.press('[data-food="kibble"]'); await until(async () => (await anim()) === 'walk'); await carry(0, -200); await sleep(300); await letGo();
  ok('picked up on its way it still gets to its food', await until(async () => (await anim()) === 'eat', 9000), await anim()); await until(async () => /Thank you/.test(await text(companion)), 14000); ok('and that counts too', await until(async () => (await meals()) === before + 2), await meals());
  const errors = [...companion.logs, ...w.logs, ...w2.logs, ...w3.logs, ...dock.logs]; ok('without errors', !errors.length, JSON.stringify(errors).slice(0, 400));
});
await sect('float', async () => {
  // Without gravity it stays wherever it is put. Switched in the settings, as a person would.
  await reset(); await at(level); await invoke('settings_open', { page: 'companion' }); const win = await until(async () => (await surfaces()).settings); await sleep(1100);
  const chip = (n) => win.js(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.innerText.trim()==='Gravity');if(${n})b.click();return b.ariaPressed})()`);
  ok('Gravity is on at first', (await chip(0)) === 'true'); await win.shot(`${out}/gravity.png`, false); await chip(1); ok('and can be turned off', await until(async () => (await chip(0)) === 'false' && (await invoke('settings_get')).companion.gravity === false));
  await sleep(500); ok('turning it off moves nothing', Math.abs((await cat()).y - level) <= 3, JSON.stringify(await cat()));
  await carry(-300, -400); await sleep(250); await letGo(); const up = await cat(); await sleep(1800); ok('it hangs where it was let go', Math.abs((await cat()).y - up.y) < 3 && up.y < level - 380, JSON.stringify([up, await cat()]));
  await invoke('surfaces_reconcile'); await sleep(900); ok('also after a restart of its window', Math.abs((await cat()).y - up.y) < 3 && Math.abs((await cat()).x - up.x) < 3, JSON.stringify([up, await cat()]));
  await companion.press('[role=button]', 'right'); const w = await meal(); await sleep(400); await w.press('[data-food="kibble"]');
  ok('it still comes down to eat', await until(async () => (await anim()) === 'eat' && Math.min(Math.abs((await cat()).y - floor), Math.abs((await cat()).y - level)) <= 3, 12000), JSON.stringify([await anim(), await cat()]));
  ok('and goes back up', await until(async () => Math.abs((await cat()).y - up.y) <= 4, 20000), JSON.stringify([up, await cat()])); await sleep(500);
  await chip(1); ok('with gravity back it falls', await until(async () => { const y = (await cat()).y; return Math.abs(y - floor) <= 3 || Math.abs(y - level) <= 3; }), JSON.stringify(await cat()));
  await sleep(700); const low = await cat(); await chip(1); await sleep(900); ok('and does not jump back up when it is off again', Math.abs((await cat()).y - low.y) <= 3, JSON.stringify([low, await cat()]));
  await chip(1); if (win.logs.length) ok('settings console clean', false, win.logs[0].slice(0, 300)); await win.js(`document.querySelector('[aria-label="Close"]').click()`).catch(() => {});
});
await sect('dock', async () => {
  // The dock goes while the bowl stands on it.
  await reset(); await at(level); await sleep(500); await companion.press('[role=button]', 'right'); const w = await meal(); await sleep(400); await w.press('[data-food="kibble"]');
  const low = () => w.js(`(()=>{const r=document.querySelector('[data-bowl]')?.getBoundingClientRect();return r?innerHeight-r.bottom:null})()`); const high = (floor - level) / m.scale - 3;
  ok('near the cat the bowl lands on the dock', await until(async () => Math.abs((await low()) - high) < 2, 3000), [await low(), high]);
  await set({ dock: { enabled: false } }); ok('without the dock the cat eats on the floor', await until(async () => (await anim()) === 'eat' && Math.abs((await cat()).y - floor) <= 3, 9000), JSON.stringify([await anim(), await cat()]));
  await until(async () => /Thank you/.test(await text(companion)), 12000); await set({ dock: { enabled: true } }); ok('and hops up again with it', !!(await at(level)), JSON.stringify(await cat()));
});
await set({ general: { hideTaskbar: keep.general.hideTaskbar }, dock: { autoHide: keep.dock.autoHide, hideMaximised: keep.dock.hideMaximised }, monitors: { [m.key]: { companion: null } }, companion: { gravity: true, wander: keep.companion.wander, naps: keep.companion.naps, frequency: keep.companion.frequency, size: keep.companion.size, speech: keep.companion.speech, pos: null } });
console.log(fail ? `${fail} failed` : 'all passed'); process.exit(0);
