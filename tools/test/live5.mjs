// The tools: search, clipboard, boards, image tools, canvas, planner and reminders. Works in tools/out/files and a
// made-up clipboard, so nothing personal is read.
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { surfaces, sleep } from './cdp.mjs';
const out = process.argv[2];
const only = process.argv[3];
let s = await surfaces();
const { desktop } = s;
let fail = 0;
const ok = (n, g, x = '') => { if (!g) fail++; console.log(g ? 'ok  ' : 'FAIL', n, g ? '' : JSON.stringify(x)); };
const sect = async (n, f) => { if (only && only !== n) return; const t = Date.now(); try { await f(); } catch (e) { ok(n + ' threw', false, e.message.slice(0, 400)); } console.log(`-- ${n} ${((Date.now() - t) / 1000).toFixed(1)}s`); };
const invoke = (c, a = {}) => desktop.js(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(c)}, ${JSON.stringify(a)})`);
const until = async (f, ms = 5000) => { const t = Date.now(); let v; while (Date.now() - t < ms) { v = await f(); if (v) return v; await sleep(70); } return v; };
const set = (patch) => invoke('settings_patch', { patch });
const clean = async (...kinds) => { for (const kind of kinds) for (const r of await invoke('records_list', { kind })) await invoke('record_delete', { kind, id: r.id }); };
const text = (p) => p.js('document.body.innerText');
const button = (name) => `(${`[...document.querySelectorAll('button')].find(b=>(b.getAttribute('aria-label')||b.textContent).trim().startsWith(${JSON.stringify(name)}))`})`;
const windows = () => desktop.js(`window.__TAURI_INTERNALS__.invoke('plugin:window|get_all_windows')`);
/** Opens a tool and attaches to its page. */
const open = async (id, arg) => {
  await invoke('tool_open', { id, arg });
  const p = await until(async () => { const n = await surfaces(); return n[id]; }, 9000);
  if (!p) throw new Error(`${id} did not open`);
  await until(() => p.js(`document.querySelector('h1,input') && !!document.body.innerText`));
  await sleep(450);
  return p;
};
const close = async (p, id) => { await p.press(button('Close')); ok(`${id} closes`, await until(async () => !(await windows()).includes(`app-${id}`))); };
const setValue = (p, sel, v) => p.js(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});const d=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e),'value');d.set.call(e,${JSON.stringify(v)});e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}))})()`);
const drag = async (p, pts, steps = 8, mods = 0) => {
  await p.mouse('mouseMoved', ...pts[0]);
  await p.mouse('mousePressed', ...pts[0], { button: 'left', buttons: 1, clickCount: 1, modifiers: mods });
  for (let i = 1; i < pts.length; i++) for (let k = 1; k <= steps; k++) await p.mouse('mouseMoved', pts[i - 1][0] + ((pts[i][0] - pts[i - 1][0]) * k) / steps, pts[i - 1][1] + ((pts[i][1] - pts[i - 1][1]) * k) / steps, { button: 'left', buttons: 1, modifiers: mods });
  await sleep(60);
  await p.mouse('mouseReleased', ...pts.at(-1), { button: 'left', clickCount: 1, modifiers: mods });
};
const ctrl = async (p, key, shift = false) => { for (const type of ['rawKeyDown', 'keyUp']) await p.send('Input.dispatchKeyEvent', { type, key, code: 'Key' + key.toUpperCase(), windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0), modifiers: 2 + (shift ? 8 : 0) }); await sleep(120); };
const drop = async (p, x, y, data) => { const d = { items: [], files: [], dragOperationsMask: 1, ...data }; for (const type of ['dragEnter', 'dragOver', 'drop']) await p.send('Input.dispatchDragEvent', { type, x, y, data: d }); };

/** A 24-bit BMP of a bright ball on a dark ground: something the cut-out can recognise. */
const bmp = (w, h, hue = 0) => {
  const row = Math.ceil((w * 3) / 4) * 4;
  const b = Buffer.alloc(54 + row * h);
  b.write('BM'); b.writeUInt32LE(b.length, 2); b.writeUInt32LE(54, 10); b.writeUInt32LE(40, 14); b.writeInt32LE(w, 18); b.writeInt32LE(h, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const d = Math.hypot(x - w / 2, y - h / 2) / (Math.min(w, h) * 0.32);
    const l = d < 1 ? 1 - Math.hypot(x - w * 0.42, y - h * 0.6) / Math.min(w, h) : 0;
    const c = d < 1 ? [40 * l, 110 * l + 40, 245 * l + 30] : [60 + (40 * y) / h, 45, 30 + hue];
    c.forEach((v, k) => (b[54 + y * row + x * 3 + k] = Math.max(0, Math.min(255, v))));
  }
  return b;
};
const root = resolve('tools/out/files');
rmSync(root, { recursive: true, force: true });
mkdirSync(`${root}/Trips/Lisbon`, { recursive: true });
mkdirSync(`${root}/export`, { recursive: true });
writeFileSync(`${root}/Trips/Lisbon/tram 28.bmp`, bmp(420, 300));
writeFileSync(`${root}/Trips/Lisbon/tall.bmp`, bmp(260, 420, 90));
writeFileSync(`${root}/Trips/Lisbon/wide.bmp`, bmp(640, 240, 160));
writeFileSync(`${root}/Trips/packing list.txt`, 'Socks\nCharger\nCamera');
for (let i = 0; i < 30; i++) writeFileSync(`${root}/Trips/receipt ${i}.pdf`, 'x'.repeat(100 * i + 1));
const win = (f) => `${root}/${f}`.replaceAll('/', '\\');

await sect('search', async () => {
  await invoke('files_forget').catch(() => {});
  const p = await open('search');
  ok('explains itself before starting', /list of the file names/.test(await text(p)));
  await p.shot(`${out}/search-start.png`);
  await p.press(button('Start'));
  ok('index is built', await until(async () => { const f = await invoke('files_state'); return f.state === 'ready' && f.count >= 34; }, 9000), await invoke('files_state'));
  const find = async (q, want, ms) => { await setValue(p, 'input', q); return until(async () => { const t = await p.js(`[...document.querySelectorAll('[role=option]')].map(e=>e.title).join('|')`); return want(t) && t; }, ms); };
  ok('finds by part of a name', await find('tram', (t) => t.endsWith('tram 28.bmp') && !t.includes('|')));
  ok('words in any order', await find('list pack', (t) => t.endsWith('packing list.txt')));
  ok('preview shows the text and details', await until(async () => /Charger/.test(await text(p)) && /TXT/.test(await text(p))), await text(p));
  ok('says when nothing matches', (await find('zzqq', (t) => t === ''), await until(async () => /Nothing is named/.test(await text(p)))));
  await find('receipt 1', (t) => t.includes('receipt 1.pdf'));
  ok('closest name comes first', (await p.js(`document.querySelector('[role=option]').title`)).endsWith('receipt 1.pdf'));
  await p.key('ArrowDown', 'ArrowDown', 40);
  ok('arrow keys move through the list', await until(() => p.js(`[...document.querySelectorAll('[role=option]')].findIndex(e=>e.ariaSelected==='true')===1`)));
  await p.shot(`${out}/search.png`);
  await find('', () => true);
  await p.press(button('Pictures').replace("'button'", "'[role=radio]'"));
  ok('pictures show as a grid with previews', await until(() => p.js(`document.querySelectorAll('[role=option] img').length>=3`), 9000));
  await sleep(400); await p.shot(`${out}/search-pictures.png`);
  await p.press(button('Everything').replace("'button'", "'[role=radio]'"));
  writeFileSync(`${root}/Trips/brand new ferry.txt`, 'x');
  ok('a new file turns up by itself', await find('ferry', (t) => t.includes('brand new ferry'), 7000));
  renameSync(`${root}/Trips/Lisbon`, `${root}/Trips/Porto`);
  ok('a renamed folder is followed', await find('tram', (t) => /Porto/.test(t), 7000), await p.js(`document.querySelector('[role=option]')?.title`));
  renameSync(`${root}/Trips/Porto`, `${root}/Trips/Lisbon`);
  await until(async () => { await sleep(300); return find('tram', (t) => /Lisbon/.test(t), 500); }, 7000);
  ok('refuses files it did not find', await invoke('files_do', { id: 99999999, action: 'open' }).then(() => false, () => true));
  ok('no errors', !p.logs.length, p.logs); await close(p, 'search');
});

await sect('clipboard', async () => {
  await invoke('clip_clear', { pinned: true }); await set({ clipboard: { enabled: false, paused: false, images: true, keep: false, ignore: [] } });
  const say = (t, a = 'Notepad') => invoke('clip_pretend', { text: t, source: a });
  const p = await open('clipboard');
  await say('before');
  ok('nothing is saved while off', /Remember what you copy/.test(await text(p)) && !(await invoke('clip_list')).length);
  await p.shot(`${out}/clipboard-start.png`);
  await p.press(button('Turn on')); await until(async () => (await invoke('settings_get')).clipboard.enabled);
  await say('first thing'); await say('https://example.com/a/long/address'); await say('def hello():\n    print("hi")', 'Code'); await say(`file:${win('Trips/Lisbon/tram 28.bmp')}`, 'Chrome');
  ok('texts and a picture are listed', await until(async () => /first thing/.test(await text(p)) && (await p.js(`document.querySelectorAll('li img').length`)) === 1), await text(p));
  await sleep(300); await p.shot(`${out}/clipboard.png`);
  await p.press(button('Copy first thing'));
  ok('copying again says so and moves it up', await until(async () => /Copied/.test(await text(p))) && (await until(async () => (await invoke('clip_list'))[0].text === 'first thing')));
  await p.press(`(document.querySelector('li [aria-label=Pin]'))`); await until(async () => (await invoke('clip_list'))[0].pinned);
  for (let i = 0; i < 26; i++) await say(`number ${i}`);
  const l = await invoke('clip_list');
  ok('24 and the pin are kept', l.length === 25 && l[0].text === 'first thing', l.length);
  await setValue(p, 'input', 'number 2');
  ok('search narrows the list', await until(async () => (await p.js(`document.querySelectorAll('li').length`)) === 7), await p.js(`document.querySelectorAll('li').length`));
  await set({ clipboard: { ignore: ['KeePass'] } }); await say('secret', 'KeePass');
  ok('an ignored app is not saved', !(await invoke('clip_list')).some((c) => c.text === 'secret'));
  await set({ clipboard: { paused: true } }); await say('while paused');
  ok('paused means paused', !(await invoke('clip_list')).some((c) => c.text === 'while paused'));
  await p.press(button('Clear')); await p.press(button('Clear'));
  ok('clear keeps the pin', await until(async () => (await invoke('clip_list')).length === 1));
  await set({ clipboard: { paused: false } });
  ok('no errors', !p.logs.length, p.logs); await close(p, 'clipboard');
});

await sect('boards', async () => {
  await clean('board', 'pin');
  const site = createServer((q, r) => {
    if (q.url === '/page') return r.end('');
    if (q.url.endsWith('.bmp')) return (r.setHeader('content-type', 'image/bmp'), r.end(bmp(300 + (q.url.length % 5) * 40, 260, q.url.charCodeAt(1))));
    r.setHeader('content-type', 'text/html'); r.end('<title>Old lamps</title><meta property="og:image" content="/share.bmp"><img src="a.bmp"><img data-src="/bb.bmp"><img src="gone.png">');
  }).listen(9391, '127.0.0.1');
  const web = 'http://127.0.0.1:9391';
  const p = await open('boards');
  await p.shot(`${out}/boards-start.png`);
  const pins = () => invoke('records_list', { kind: 'pin' });
  await drop(p, 600, 400, { files: ['tram 28', 'tall', 'wide'].map((f) => win(`Trips/Lisbon/${f}.bmp`)) });
  ok('dropped files make a board', await until(async () => (await pins()).length === 3), (await pins()).length);
  await drop(p, 600, 400, { items: [{ mimeType: 'text/html', data: `<a href="${web}/"><img src="${web}/dragged.bmp"></a>` }, { mimeType: 'text/uri-list', data: `${web}/` }] });
  ok('a picture dragged from a website is saved with its page', await until(async () => (await pins()).some((x) => x.source === `${web}/`)), await pins());
  await p.press(button('Link')); await sleep(150); await setValue(p, '[role=dialog] input', `${web}/gallery`); await p.press(button('Add').replace("'button'", "'[role=dialog] button'"));
  ok('a page offers its pictures', await until(async () => (await p.js(`document.querySelectorAll('[role=dialog] [aria-pressed]').length`)) === 3, 8000), await text(p));
  await p.press(`(document.querySelectorAll('[role=dialog] [aria-pressed]')[0])`); await p.press(`(document.querySelectorAll('[role=dialog] [aria-pressed]')[1])`); await sleep(250); await p.shot(`${out}/boards-page.png`);
  await p.press(button('Add 2'));
  ok('the chosen ones are added', await until(async () => (await pins()).length === 6), (await pins()).length);
  await sleep(600);
  const order = async () => (await pins()).sort((a, b) => a.order - b.order).map((x) => x.id);
  const before = await order();
  const spot = (i) => p.js(`(()=>{const f=[...document.querySelectorAll('figure')][${i}].getBoundingClientRect();return [f.x+f.width/2,f.y+f.height/2]})()`);
  const [a, b] = [await spot(0), await spot(3)];
  await drag(p, [a, b], 12); await sleep(500);
  const after = await order();
  ok('dragging rearranges', after[0] !== before[0] && after.indexOf(before[0]) > 0 && after.length === 6, [before, after]);
  await p.press('figure button'); await until(() => p.js(`!!document.querySelector('[role=dialog] textarea')`));
  await p.press('[role=dialog] textarea'); await p.type('Warm light by the river'); await p.press('[role=dialog] aside input'); await p.type('lamps'); await p.key('Enter', 'Enter', 13); await sleep(250);
  ok('description and tag are saved', (await pins()).some((x) => x.note === 'Warm light by the river' && x.tags[0] === 'lamps'), await pins());
  await p.shot(`${out}/boards-viewer.png`);
  await p.key('Escape', 'Escape', 27); await p.press(button('Close picture')).catch(() => {}); await sleep(250); await p.shot(`${out}/boards.png`);
  await setValue(p, 'input', 'river');
  ok('search looks in descriptions', await until(async () => (await p.js(`document.querySelectorAll('figure').length`)) === 1));
  await setValue(p, 'input', ''); await until(async () => (await p.js(`document.querySelectorAll('figure').length`)) === 6);
  const board = (await invoke('records_list', { kind: 'board' }))[0];
  const saved = await invoke('board_export', { board: board.id, into: win('export') });
  const files = readdirSync(saved);
  ok('export writes the pictures and a page', files.length === 7 && readFileSync(`${saved}/index.html`, 'utf8').includes('Warm light'), files);
  ok('a second export does not replace the first', (await invoke('board_export', { board: board.id, into: win('export') })) !== saved);
  await p.press('figure button'); await sleep(200); await p.press(button('Remove from board'));
  ok('delete', await until(async () => (await pins()).length === 5)); await p.press(button('Undo'));
  ok('undo brings it back', await until(async () => (await pins()).length === 6));
  site.close(); ok('no errors', !p.logs.length, p.logs); await close(p, 'boards');
});

await sect('images', async () => {
  await clean('edit');
  const pic = (await invoke('picture_import', { paths: [win('Trips/Lisbon/tram 28.bmp')] })).pics[0];
  const p = await open('images', pic);
  await p.press(button('Remove background').replace('find(', 'findLast('));
  ok('background is removed', await until(async () => (await invoke('records_list', { kind: 'edit' })).length === 1, 30000), p.logs);
  const e = (await invoke('records_list', { kind: 'edit' }))[0];
  const alpha = (file) => p.js(`(async()=>{const i=new Image();i.crossOrigin='anonymous';i.src='http://asset.localhost/'+encodeURIComponent(${JSON.stringify(file)});await i.decode();const c=document.createElement('canvas');c.width=i.width;c.height=i.height;const x=c.getContext('2d');x.drawImage(i,0,0);return [x.getImageData(4,4,1,1).data[3],x.getImageData(i.width>>1,i.height>>1,1,1).data[3],i.width,i.height]})()`);
  const px = await alpha(e.to.file);
  ok('the corner is clear and the subject is not', px[0] < 20 && px[1] > 235 && px[2] === 420, px);
  await sleep(300); await p.shot(`${out}/images.png`);
  const c = await p.at('[role=slider]'); await drag(p, [[c[0], c[1]], [c[0] + 120, c[1]]]);
  ok('the divider moves', Number(await p.js(`document.querySelector('[role=slider]').ariaValueNow`)) > 60);
  await p.press(button('Enlarge'));
  ok('enlarging works', await until(async () => (await invoke('records_list', { kind: 'edit' })).some((x) => x.op === 'upscale2' && x.to.w === 840), 60000), p.logs);
  await sleep(300); await p.shot(`${out}/images-big.png`);
  await invoke('picture_export', { file: e.to.file, path: win('export/cut.jpg') });
  ok('export converts to what was asked for', readFileSync(`${root}/export/cut.jpg`).subarray(0, 2).toString('hex') === 'ffd8');
  ok('only its own pictures can be opened', await invoke('image_process', { file: win('Trips/Lisbon/tall.bmp'), op: 'cutout' }).then(() => false, () => true));
  ok('no errors', !p.logs.length, p.logs); await close(p, 'images');
});

// Fetches 170 MB, so only when asked for by name.
if (only === 'download') await sect('download', async () => {
  const pic = (await invoke('picture_import', { paths: [win('Trips/Lisbon/tram 28.bmp')] })).pics[0];
  const p = await open('images', pic);
  ok('the detailed version is offered', await until(() => p.js(`!!${button('Get the detailed version')}`)));
  await p.press(button('Get the detailed version')); ok('it can be stopped', await until(() => p.js(`!!${button('Stop')}`))); await sleep(1500); await p.press(button('Stop'));
  ok('and is offered again', await until(() => p.js(`!!${button('Get the detailed version')}`), 9000)); ok('without calling it an error', !p.logs.length && !/did not match/.test(await text(p)), [p.logs, await text(p)]);
  await p.press(button('Get the detailed version'));
  ok('it arrives and is checked', await until(async () => (await invoke('image_models')).fine, 240000), await text(p));
  const was = (await invoke('records_list', { kind: 'edit' })).length; await until(() => p.js(`!!${button('Detailed')}`));
  await p.press(button('Remove background').replace('find(', 'findLast('));
  ok('and cuts out a picture', await until(async () => (await invoke('records_list', { kind: 'edit' })).length > was, 90000), p.logs); await sleep(400); await p.shot(`${out}/images-fine.png`);
  await close(p, 'images');
});

await sect('canvas', async () => {
  for (const r of await invoke('canvas_list')) await invoke('canvas_delete', { id: r.id });
  const p = await open('canvas');
  const doc = async () => { const l = await invoke('canvas_list'); return l[0] && { ...l[0], ...JSON.parse(await invoke('canvas_get', { id: l[0].id })) }; };
  const count = (n, t) => until(async () => { const d = await doc(); return (t ? d?.items.filter((i) => i.t === t) : d?.items)?.length === n; });
  const wave = Array.from({ length: 9 }, (_, i) => [260 + i * 55, 260 + Math.sin(i) * 60]);
  ok('a blank page is not saved', !(await doc()));
  await drag(p, wave, 6);
  ok('a pen stroke is saved by itself', await count(1, 'stroke'), await doc());
  const smooth = (await doc()).items[0].pts.length / 3; ok('with enough points to be smooth', smooth > 30, smooth);
  const tool = (k) => p.key(k, 'Key' + k.toUpperCase(), k.toUpperCase().charCodeAt(0));
  await tool('n'); await p.press(button('Colour #e5484d')); await drag(p, wave.map(([x, y]) => [x, y + 110]), 6);
  await tool('r'); await drag(p, [[300, 480], [460, 580]]); await tool('o'); await drag(p, [[500, 480], [640, 580]]); await tool('a'); await drag(p, [[680, 570], [820, 490]]);
  ok('pencil and shapes', await count(5), (await doc())?.items.length);
  await tool('t'); await p.click(300, 620); await sleep(200); await p.type('Hello canvas'); await p.click(900, 620);
  ok('text', await count(1, 'text'), (await doc())?.items.map((i) => i.t));
  await tool('e'); await drag(p, [[480, 180], [480, 290]], 14);
  ok('the eraser splits the stroke', await count(3, 'stroke'), (await doc()).items.length);
  await ctrl(p, 'z'); ok('undo', await count(2, 'stroke'));
  await ctrl(p, 'y'); ok('redo', await count(3, 'stroke'));
  await ctrl(p, 'z'); await count(2, 'stroke');
  await tool('v'); const r0 = (await doc()).items.find((i) => i.kind === 'rect');
  await drag(p, [[300, 530], [300, 640]]); await sleep(900);
  const r1 = (await doc()).items.find((i) => i.kind === 'rect');
  ok('select and move', Math.abs(r1.y - r0.y - 110) < 2 && r1.x === r0.x, [r0, r1]);
  await p.key('Delete', 'Delete', 46); ok('delete', await count(0, 'shape') || (await doc()).items.filter((i) => i.kind === 'rect').length === 0);
  await ctrl(p, 'z');
  await drop(p, 860, 300, { files: [win('Trips/Lisbon/tram 28.bmp')] }); ok('a dropped picture is placed', await count(1, 'image'));
  for (const [name, paper] of [['Blueprint', 'blueprint'], ['Dark', 'dark'], ['Grid', 'grid'], ['Dotted', 'dotted'], ['Lined', 'lined']]) {
    if (!(await p.js(`document.querySelector('[aria-label=Paper]').ariaExpanded==='true'`))) await p.press('[aria-label=Paper]');
    await sleep(120); await p.press(button(name)); ok(`${name} paper`, await until(async () => (await doc()).paper === paper));
    if (name === 'Blueprint' || name === 'Lined') { await p.press('[aria-label=Paper]'); await p.key('Escape', 'Escape', 27); await sleep(200); await p.shot(`${out}/canvas-${paper}.png`, false); }
  }
  const zoom = () => p.js(`document.querySelector('[title^="Back to 100%"]').textContent`);
  await p.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 600, y: 400, deltaX: 0, deltaY: -120, modifiers: 2 }); ok('ctrl and wheel zoom', await until(async () => parseInt(await zoom()) > 110), await zoom());
  await p.press(button('Show everything')); await sleep(200);
  await p.press(button('All canvases')); await sleep(300); await p.shot(`${out}/canvas-shelf.png`, false); await p.press(button('New canvas')); await sleep(300);
  await drag(p, [[400, 300], [600, 420]]); ok('several canvases', await until(async () => (await invoke('canvas_list')).length === 2));
  await drag(p, [[400, 500], [600, 520]]); await p.press(button('Close'));
  ok('closing saves the last stroke', await until(async () => (await doc())?.items.length === 2), (await doc())?.items.length);
  await until(async () => !(await windows()).includes('app-canvas')); const q = await open('canvas'); await sleep(300);
  ok('it opens again where it was left', await q.js(`!!document.querySelector('canvas') && document.querySelector('[aria-label="Canvas name"]').value==='Untitled'`));
  ok('no errors', !p.logs.length && !q.logs.length, [p.logs, q.logs]); await close(q, 'canvas');
});

await sect('planner', async () => {
  await clean('plan', 'category');
  const p = await open('planner');
  const plans = () => invoke('records_list', { kind: 'plan' });
  await p.press(`(document.querySelectorAll('section[data-day]')[2].querySelector('button'))`); await sleep(200);
  await p.type('Dentist'); await p.key('Enter', 'Enter', 13); await until(async () => (await plans()).length === 1);
  await setValue(p, 'aside input[type=time]', '10:30'); await sleep(200); await setValue(p, 'aside [aria-label=Ends]', '11:15'); await sleep(200); await setValue(p, 'aside select', '10'); await sleep(300);
  const d = (await plans())[0];
  ok('an event with times and a reminder', d?.text === 'Dentist' && d.start === '10:30' && d.end === '11:15' && new Date(d.remindAt).getMinutes() === 20, d);
  await p.press(button('Task').replace("'button'", "'aside [role=radio]'")); await p.press(button('Health').replace("'button'", "'aside button'")); await sleep(300);
  const t = (await plans())[0]; ok('kind and category', t.kind === 'task' && t.color === 3, t);
  const week = await p.js(`[...document.querySelectorAll('section[data-day]')].map(s=>s.dataset.day)`);
  const day = (i, x) => invoke('record_put', { kind: 'plan', id: `p${i}-${x.text}`, data: { day: week[i], color: 0, kind: 'event', ...x } });
  const pic = (await invoke('picture_import', { paths: [win('Trips/Lisbon/wide.bmp')] })).pics[0];
  await day(0, { text: 'Gym', start: '07:00', end: '08:00', color: 3 }); await day(0, { text: 'Team call', start: '11:00', color: 2, note: 'Bring the numbers' }); await day(1, { text: 'Water the plants', kind: 'task', done: true, color: 0 }); await day(3, { text: 'Design review', start: '14:00', end: '15:30', color: 1 }); await day(4, { text: 'Film night', start: '20:00', color: 5, pic }); await day(5, { text: 'Lisbon', color: 4, pic }); await day(5, { text: 'Pack bags', kind: 'task', color: 4 });
  await until(async () => /Pack bags/.test(await text(p))); await sleep(400); await p.shot(`${out}/planner.png`);
  await p.press('[role=checkbox]'); await sleep(200);
  const card = (n) => `([...document.querySelectorAll('article')].find(a=>a.ariaLabel===${JSON.stringify(n)}))`;
  const from = await p.at(card('Dentist')), to = await p.at(`(document.querySelector('section[data-day="${week[4]}"]'))`);
  await drag(p, [[from[0], from[1]], [to[0], to[1]]], 10);
  ok('dragging moves it to another day, reminder included', await until(async () => { const x = (await plans()).find((x) => x.text === 'Dentist'); return x.day === week[4] && new Date(x.remindAt).getDate() === Number(week[4].slice(8)); }), await plans());
  await p.press(card('Gym')); await until(() => p.js(`!!document.querySelector('aside')`)); await p.press(button('Delete').replace("'button'", "'aside button'"));
  ok('delete', await until(async () => !(await plans()).some((x) => x.text === 'Gym'))); await p.press(button('Undo')); ok('undo', await until(async () => (await plans()).some((x) => x.text === 'Gym')));
  await p.press(button('Next week')); ok('other weeks are separate', await until(async () => !/Lisbon/.test(await text(p))));
  ok('no errors', !p.logs.length, p.logs); await close(p, 'planner');
});

await sect('reminders', async () => {
  await clean('plan'); await set({ notifications: { enabled: false, sound: 'none' } });
  const now = Date.now();
  await invoke('record_put', { kind: 'plan', id: 'r1', data: { day: '2027-01-01', text: 'Tea is ready', color: 0, kind: 'reminder', remind: 0, remindAt: now + 2500 } });
  await sleep(600); ok('nothing early', !(await invoke('reminders_due')).length);
  const t = await until(async () => { const x = (await surfaces()).toasts; return x && /Tea is ready/.test(await text(x)) && x; }, 9000);
  ok('a card appears even with notifications off', t, Object.keys(await surfaces()));
  if (!t) return;
  const late = Date.now() - now - 2500; ok('on time', late < 2500, late);
  await sleep(700); await t.shot(`${out}/reminder.png`);
  await t.press(button('Later')); await sleep(400);
  const again = (await invoke('records_list', { kind: 'plan' }))[0]; ok('later means ten minutes', Math.abs(again.remindAt - Date.now() - 600e3) < 3000, again);
  await invoke('record_put', { kind: 'plan', id: 'r1', data: { ...again, remindAt: Date.now() - 5 } });
  const u = await until(async () => { const x = (await surfaces()).toasts; return x && /Tea is ready/.test(await text(x)) && x; }); await sleep(700);
  await u.press(button('Done')); ok('done closes it, and the card window goes away', await until(async () => !(await surfaces()).toasts && !(await invoke('reminders_due')).length));
  await invoke('record_delete', { kind: 'plan', id: 'r1' });
});

await sect('widgets', async () => {
  const kept = await invoke('records_list', { kind: 'widget' }); await clean('widget', 'plan'); await invoke('clip_clear', { pinned: true });
  const monitor = (await invoke('monitors_list'))[0].key;
  await invoke('record_put', { kind: 'widget', id: 'w1', data: { kind: 'reminders', monitor, x: 24, y: 24, w: 280, h: 200, rw: 1920, rh: 1032, config: {} } });
  await invoke('record_put', { kind: 'widget', id: 'w2', data: { kind: 'clipboard', monitor, x: 324, y: 24, w: 290, h: 240, rw: 1920, rh: 1032, config: {} } });
  await invoke('clip_pretend', { text: 'From the widget', source: 'Notepad' });
  await until(() => desktop.js(`!!document.querySelector('[aria-label="Remind me"]')`)); await sleep(400);
  await desktop.press('[aria-label="Remind me"]'); await desktop.type('stretch in 20 min'); await sleep(150); await desktop.key('Enter', 'Enter', 13);
  ok('a typed reminder is set', await until(async () => { const r = (await invoke('records_list', { kind: 'plan' }))[0]; return r?.text === 'stretch' && Math.abs(r.remindAt - Date.now() - 1200e3) < 61e3; }));
  ok('the clipboard widget lists it', await until(async () => /From the widget/.test(await text(desktop)))); await sleep(300);
  await desktop.shot(`${out}/widgets5.png`);
  ok('the keys are set or reported', Array.isArray(await invoke('hotkeys_taken')));
  await clean('widget', 'plan'); for (const { id, ...data } of kept) await invoke('record_put', { kind: 'widget', id, data });
});
console.log(fail ? `${fail} FAILED` : 'all passed');
process.exit(fail ? 1 : 0);
