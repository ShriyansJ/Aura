// Lyrics, volume, notifications, messages and the Discord call, with a silent player, made-up senders and a stand-in
// for Discord (quiet.sh starts all three). Meant for the hidden desktop.
import { surfaces, sleep } from './cdp.mjs';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
const out = process.argv[2];
let s = await surfaces();
const { desktop, notch } = s;
let fail = 0;
const ok = (n, g, x = '') => { if (!g) fail++; console.log(g ? 'ok  ' : 'FAIL', n, g ? '' : x); };
const only = process.argv[3];
const sect = async (n, f) => { if (only && only !== n) return; const t = Date.now(); try { await f(); } catch (e) { ok(n + ' threw', false, e.message.slice(0, 300)); } console.log(`-- ${n} ${((Date.now() - t) / 1000).toFixed(1)}s`); };
const invoke = (c, a = {}) => desktop.js(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(c)}, ${JSON.stringify(a)})`);
const set = (patch) => invoke('settings_patch', { patch });
const until = async (f, ms = 4000) => { const t = Date.now(); let v; while (Date.now() - t < ms) { v = await f(); if (v) return v; await sleep(80); } return v; };
const text = (p) => p.js('document.body.innerText');
const toast = (...a) => spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'tools/test/toast.ps1', ...a], { encoding: 'utf8' }).stderr;
const mock = async (p = '/') => (await fetch('http://127.0.0.1:9390' + p)).json();
const send = (evt, data) => mock(`/do?evt=${evt}&data=${encodeURIComponent(JSON.stringify(data))}`);
const monitor = (await invoke('monitors_list'))[0].key;
const put = (kind, x, y, w, h) => invoke('record_put', { kind: 'widget', id: `c-${kind}`, data: { kind, monitor, x, y, w, h, rw: 1920, rh: 1032, config: {} } });
const panel = (kind) => `[...document.querySelectorAll('.glass')].find(g=>g.innerText.includes(${JSON.stringify(kind)}))`;

const kept = await invoke('records_list', { kind: 'widget' });
for (const r of kept) await invoke('record_delete', { kind: 'widget', id: r.id });
await put('music', 24, 24, 330, 172); await put('lyrics', 24, 214, 330, 200); await put('messages', 24, 432, 300, 250); await put('notifications', 380, 24, 300, 300); await put('discord', 380, 342, 270, 220);
await sleep(700);
ok('widgets explain themselves before setup', /Turn on lyrics/.test(await text(desktop)) && /notifications Windows receives/.test(await text(desktop)) && /voice channel/.test(await text(desktop)), await text(desktop));
await desktop.shot(`${out}/empty.png`);

await sect('music', async () => {
  const tmp = execFileSync('cygpath', ['-m', '/tmp/aura-player'], { encoding: 'utf8' }).trim();
  const play = (title, artist, duration, position) => { writeFileSync(`${tmp}/cmd.tmp`, [title, artist, duration, position].join('|')); renameSync(`${tmp}/cmd.tmp`, `${tmp}/cmd.txt`); };
  const did = () => { try { return readFileSync(`${tmp}/did.txt`, 'utf8').trim().split(/\r?\n/).at(-1); } catch { return ''; } };
  play('Auld Lang Syne', 'Pentatonix', 152, 20);
  ok('track arrives from another program', await until(async () => (await invoke('media_now'))?.title === 'Auld Lang Syne', 9000));
  const now = await invoke('media_now');
  if (now?.title !== 'Auld Lang Syne') return;
  for (const on of [true, false]) { await invoke('media_control', { action: 'shuffle' }); ok(`shuffle turns ${on ? 'on' : 'off'}`, await until(async () => (await invoke('media_now'))?.shuffle === on), await invoke('media_now')); }
  for (const mode of ['list', 'track', 'none']) { await invoke('media_control', { action: 'repeat' }); ok(`repeat goes to ${mode}`, await until(async () => (await invoke('media_now'))?.repeat === mode), await invoke('media_now')); }
  ok('no lyrics are fetched before they are turned on', (await invoke('lyrics_get', { title: now.title, artist: now.artist, album: '', seconds: 152 })).synced === null);
  await desktop.press(`(${`[...document.querySelectorAll('button')].find(b=>b.textContent==='Turn on lyrics')`})`);
  ok('lyrics load', await until(() => desktop.js(`document.querySelectorAll('[data-now]').length===1`), 9000));
  const line = () => desktop.js(`[...document.querySelectorAll('[data-now]')].map(e=>[...e.parentElement.children].indexOf(e))[0]`);
  const words = () => desktop.js(`document.querySelector('[data-now]')?.innerText`);
  const a = await line();
  ok('the notch sings along', await until(async () => { const w = await words(); return w && (await text(notch)).includes(w); }), `line ${a}`);
  await desktop.shot(`${out}/lyrics.png`); await notch.shot(`${out}/notch-lyrics.png`);
  // Every part of the music widget keeps to itself, at each size and with larger text.
  const clash = () => desktop.js(`(()=>{const g=document.querySelector('.glass:has([aria-label="Next"])');const b=g.getBoundingClientRect();const top=g.querySelector('.truncate').parentElement;const parts=[...[...top.children],g.querySelector('[data-line]'),g.querySelector('.group'),g.querySelector('[aria-label="Next"]')].filter(Boolean).map(e=>e.getBoundingClientRect());const bad=[];if(parts[0].top<b.top+6)bad.push('top '+(parts[0].top-b.top));if(parts.at(-1).bottom>b.bottom-4)bad.push('bottom');for(let i=1;i<parts.length;i++)if(g.querySelector('.group')&&parts[i].top<parts[i-1].bottom-0.6)bad.push(i+': '+(parts[i].top-parts[i-1].bottom).toFixed(1));return bad.join(', ')})()`);
  const sung = () => desktop.js(`!!document.querySelector('[data-line]')`);
  for (const scale of [1, 1.2]) {
    await set({ appearance: { scale } });
    for (const h of [92, 124, 140, 160, 172, 190, 212, 260]) {
      await put('music', 420, 700, 330, h); await sleep(650);
      const c = await clash(); ok(`music fits at ${h} high, text ×${scale}`, c === '', c);
      if (scale === 1 && h >= 172) ok(`the line shows at ${h}`, await until(sung));
      if (scale === 1 && [140, 172, 212].includes(h)) await desktop.shot(`${out}/music-${h}.png`);
    }
  }
  await set({ appearance: { scale: 1 } }); await put('music', 24, 24, 330, 172); await sleep(500);
  await desktop.js(`document.querySelector('[data-now]').parentElement.children[12].click()`);
  ok('choosing a line seeks there', await until(async () => did().startsWith('seek')) && await until(async () => (await line()) === 12), `line ${await line()}`);
  const l2 = await until(async () => (await line()) > 12, 15000);
  ok('it moves on by itself', l2);
  const v = await until(() => invoke('media_volume'), 3000);
  ok('volume is readable', typeof v === 'number', String(v));
  if (typeof v === 'number') {
    await invoke('media_volume_set', { value: 0.42 }); ok('volume changes', Math.abs((await invoke('media_volume')) - 0.42) < 0.01);
    await desktop.press('[aria-label="Volume"]'); ok('volume slider opens', await until(() => desktop.js(`!!document.querySelector('input[aria-label="Volume"]')`)));
    await desktop.shot(`${out}/volume.png`); await invoke('media_volume_set', { value: v });
  }
  await invoke('media_control', { action: 'toggle' }); ok('pause reaches the player', await until(async () => did().startsWith('pause')));
  await set({ music: { announce: true } }); await sleep(1800); s = await surfaces(); await sleep(600);
  play('Second Song', 'Nobody', 100, 0);
  ok('track card slides in', s.toasts && await until(async () => (await text(s.toasts)).includes('Second Song')));
  ok('unknown songs say so', await until(async () => /No lyrics found/.test(await text(desktop)), 9000));
  await set({ music: { announce: false } });
  writeFileSync(`${tmp}/cmd.txt`, 'quit');
});

await sect('notifications', async () => {
  await set({ notifications: { enabled: true, sound: 'none', seconds: 4 } });
  ok('access is allowed', await until(async () => (await invoke('notify_access')) === 'allowed'));
  await sleep(1500); s = await surfaces(); const t = s.toasts;
  ok('the corner surface exists', !!t); if (!t) return;
  await sleep(700);
  const t0 = Date.now(); const e = toast('-Title', 'Ann Example', '-Body', 'See you at the station at six?'); if (e) console.log(e);
  ok('card appears', await until(async () => (await text(t)).includes('Ann Example'), 6000)); console.log(`   ${Date.now() - t0} ms including sending`);
  await sleep(650); await t.shot(`${out}/toast.png`); await desktop.shot(`${out}/messages.png`);
  ok('message is listed by sender', (await text(desktop)).includes('Ann Example'));
  ok('card leaves by itself', await until(async () => !(await text(t)).includes('Ann Example'), 6000));
  toast('-Title', 'Ann Example', '-Body', 'Running late', '-Tag', 't2');
  ok('same sender shares a row with a count', await until(() => desktop.js(`(()=>{const g=${panel('Messages')};return g.innerText.match(/Ann Example/g)?.length===1&&/\\b2\\b/.test(g.innerText)})()`), 6000));
  await until(async () => (await text(t)).includes('Running late')); await sleep(600);
  await t.press('[aria-label="Dismiss"]'); ok('dismiss removes the card', await until(async () => !(await text(t)).includes('Running late'), 1500));
  ok('dismissing marks it read', (await invoke('notify_list')).find((n) => n.body === 'Running late')?.read === true);
  toast('-Title', 'Ann Example', '-Body', 'Third', '-Tag', 't3'); await until(async () => (await text(t)).includes('Third'), 6000);
  toast('-Remove', '-Tag', 't3'); ok('clearing it in Windows clears the card', await until(async () => !(await text(t)).includes('Third'), 2500));
  const id = 'Aura.Test.WhatsApp';
  await invoke('notify_app_set', { id, key: 'preview', on: false }); toast('-Title', 'Secret', '-Body', 'hidden words', '-Tag', 't4');
  ok('hidden previews are not stored', await until(async () => { const n = (await invoke('notify_list')).find((x) => x.title === 'Secret'); return n && n.body === ''; }, 6000));
  await invoke('notify_app_set', { id, key: 'allow', on: false }); toast('-Title', 'Muted one', '-Tag', 't5'); await sleep(1600);
  ok('muted apps stay out', !(await invoke('notify_list')).some((n) => n.title === 'Muted one'));
  await invoke('notify_app_set', { id, key: 'allow', on: true }); await invoke('notify_app_set', { id, key: 'preview', on: true });
  await invoke('focus_start', { mode: 'work', minutes: 5, day: '2027-01-01', label: '' }); toast('-Title', 'During focus', '-Tag', 't6');
  ok('focus holds the card back but keeps it', await until(async () => (await invoke('notify_list')).some((n) => n.title === 'During focus'), 6000) && !(await text(t)).includes('During focus'));
  await invoke('notify_app_set', { id, key: 'priority', on: true }); toast('-Title', 'Urgent', '-Tag', 't7');
  ok('priority gets through', await until(async () => (await text(t)).includes('Urgent'), 6000)); await sleep(5000);
  ok('priority stays until dismissed', (await text(t)).includes('Urgent')); await t.press('[aria-label="Dismiss"]');
  await invoke('focus_reset'); await invoke('notify_app_set', { id, key: 'priority', on: false });
  await set({ notifications: { place: 'notch' } }); await sleep(900); toast('-App', 'Aura.Test.Mail', '-Name', 'Mail Test', '-Title', 'Invoice', '-Body', 'Your order has shipped', '-Tag', 'm1');
  ok('the notch can show them instead', await until(async () => (await text(notch)).includes('Invoice'), 6000)); await sleep(700); await notch.shot(`${out}/notch-note.png`);
  ok('other apps are not messages', !(await desktop.js(`${panel('Messages')}.innerText`)).includes('Invoice') && (await text(desktop)).includes('Invoice'));
  await notch.press('[aria-label="Dismiss"]'); await set({ notifications: { place: 'corner' } });
  await invoke('notify_remove', { ids: null }); ok('clear all empties the list', (await invoke('notify_list')).length === 0 && await until(async () => (await text(desktop)).includes('Nothing new')));
});

await sect('discord', async () => {
  const d = () => invoke('discord_now'); const is = (st, ms) => until(async () => (await d()).status === st, ms);
  // Forget anything an earlier run left behind.
  await mock('/reset');
  await invoke('discord_do', { action: 'sign-out' }); await sleep(200);
  await set({ discord: { enabled: true, clientId: '' } }); ok('asks for an ID first', await is('needs-id'));
  await set({ discord: { clientId: '999999999999999999' } }); ok('a wrong ID is explained', await until(async () => /does not know/.test((await d()).error ?? '')), JSON.stringify(await d()));
  await set({ discord: { clientId: '123456789012345678' } }); ok('never asks Discord for approval unprompted', await is('sign-in') && !(await mock()).log.includes('AUTHORIZE'));
  await mock('/approve?on=0'); await invoke('discord_do', { action: 'sign-in' }); ok('waits for approval', await is('approve', 800));
  ok('refusal is explained', await until(async () => /denied/.test((await d()).error ?? '')));
  await mock('/approve?on=1'); await desktop.press(`(${`[...document.querySelectorAll('button')].find(b=>b.textContent==='Connect')`})`);
  ok('signs in without a secret', await is('ready'), JSON.stringify(await d()));
  ok('call is shown', await until(async () => { const t = await text(desktop); return ['Lounge', 'Friends', 'Robin', 'Sam', 'Alex'].every((x) => t.includes(x)); }));
  await send('SPEAKING_START', { user_id: '2' }); ok('speaking shows', await until(async () => (await d()).call.members[1].speaking)); await sleep(250);
  await desktop.shot(`${out}/discord.png`); await notch.shot(`${out}/notch-call.png`);
  await notch.mouse('mouseMoved', await notch.js('innerWidth/2'), 4); await sleep(900); await notch.shot(`${out}/notch-call-open.png`);
  const off = await notch.js(`(()=>{const mid=(e)=>{const r=e.getBoundingClientRect();return r.left+r.width/2};const n=mid(document.querySelector('.notch'));const p=document.querySelector('[data-people]'),t=document.querySelector('[data-time]'),b=document.querySelector('[aria-label="Leave call"]').getBoundingClientRect();return [mid(p)-n,mid(t)-n,t.getBoundingClientRect().top-p.getBoundingClientRect().bottom,b.top-t.getBoundingClientRect().bottom]})()`);
  ok('the people and the time sit in the middle, clear of the buttons', Math.abs(off[0]) < 1.5 && Math.abs(off[1]) < 1.5 && off[2] >= 6 && off[3] >= 6, off);
  ok('open notch names the channel', await notch.js(`!!document.querySelector('[title*="Lounge"]')`)); await notch.press('[aria-label="Mute"]');
  ok('mute reaches Discord', await until(async () => (await mock()).settings.mute) && await until(async () => (await d()).mute));
  await send('VOICE_STATE_CREATE', { voice_state: {}, user: { id: '4', username: 'kim' }, nick: 'Kim' }); await send('VOICE_STATE_DELETE', { voice_state: {}, user: { id: '2' } });
  ok('people come and go', await until(async () => (await d()).call.members.map((m) => m.name).join() === 'Robin,Alex,Kim'));
  await mock('/drop'); ok('a closed Discord is noticed', await is('closed')); await invoke('discord_do', { action: 'retry' }); ok('it comes back signed in', await is('ready'));
  await mock('/expire'); await mock('/drop'); await is('closed'); await invoke('discord_do', { action: 'retry' });
  ok('an old sign-in renews itself', await is('ready') && (await mock()).log.includes('TOKEN:refresh_token'), JSON.stringify(await d()));
  await notch.press('[aria-label="Leave call"]'); ok('leaving works', await until(async () => (await d()).call === null)); await mock('/call?on=1'); ok('joining is noticed', await until(async () => (await d()).call?.guild === 'Friends'));
  await invoke('discord_do', { action: 'sign-out' }); ok('signing out forgets', await is('sign-in')); await set({ discord: { enabled: false } }); ok('turning it off disconnects', await until(async () => !(await mock()).connected));
  await notch.mouse('mouseMoved', 5, 400);
});

await sect('looks', async () => {
  const tmp = execFileSync('cygpath', ['-m', '/tmp/aura-player'], { encoding: 'utf8' }).trim();
  const shell = (on) => desktop.js(`window.__TAURI_INTERNALS__.invoke('plugin:event|emit',{event:'shell:state',payload:{fullscreen:${on ? 'window.__AURA__.monitor.id' : 'null'},covered:[]}})`);
  writeFileSync(`${tmp}/cmd.txt`, 'Auld Lang Syne|Pentatonix|152|24');
  await mock('/approve?on=1'); await mock('/call?on=1');
  await set({ music: { lyrics: true }, discord: { enabled: true, clientId: '123456789012345678' } });
  await until(async () => (await invoke('discord_now')).status === 'sign-in'); await invoke('discord_do', { action: 'sign-in' }); await until(async () => (await invoke('discord_now')).call);
  await send('SPEAKING_START', { user_id: '2' }); await sleep(1500); await notch.shot(`${out}/rest.png`);
  const pill = () => notch.js(`(()=>{const g=document.querySelector('.notch').getBoundingClientRect();return Math.round(g.width)})()`);
  ok('resting notch holds words and faces', (await pill()) > 150, await pill());
  await notch.mouse('mouseMoved', await notch.js('innerWidth/2'), 4); await sleep(1000); await notch.shot(`${out}/open.png`);
  ok('open notch fits everything', await notch.js(`[...document.querySelectorAll('.notch button')].every(b=>{const r=b.getBoundingClientRect(),g=document.querySelector('.notch').getBoundingClientRect();return r.left>=g.left&&r.right<=g.right&&r.bottom<=g.bottom})`));
  await invoke('focus_start', { mode: 'work', minutes: 20, day: '2027-01-01', label: '' }); await sleep(900); await notch.shot(`${out}/open3.png`);
  ok('and a focus session too', await notch.js(`[...document.querySelectorAll('.notch button')].every(b=>{const r=b.getBoundingClientRect(),g=document.querySelector('.notch').getBoundingClientRect();return r.left>=g.left&&r.right<=g.right})`));
  await notch.mouse('mouseMoved', 5, 400); await invoke('focus_reset'); await sleep(1300);
  await shell(true); await sleep(900); ok('in a game the notch is gone, even with music and a call', await notch.js(`!document.querySelector('.notch')`));
  await set({ gaming: { notch: 'compact' } }); await sleep(900); await notch.shot(`${out}/game.png`); ok('in a game it stays small and shows the call', (await pill()) < 480 && (await notch.js(`document.querySelectorAll('.notch [title]').length`)) >= 3);
  await set({ gaming: { call: false } }); await sleep(400); ok('the call can be left out of games', (await notch.js(`document.querySelectorAll('.notch [title]').length`)) === 0); await set({ gaming: { call: true, notch: 'hide' } });
  await shell(false); await desktop.shot(`${out}/desk.png`);
  await invoke('settings_open', { page: 'notifications' }); await sleep(1500); const w = (await surfaces()).settings; await set({ notifications: { enabled: true } });
  for (const p of ['notifications', 'messages', 'discord', 'music', 'gaming']) { await invoke('settings_open', { page: p }); await sleep(450); ok(`the ${p} page opens`, await w.js(`document.querySelector('main [role=tab][aria-selected=true]')?.textContent.toLowerCase()==='${p === 'gaming' ? 'while playing' : p}'`), await w.js(`document.querySelector('main header')?.innerText`)); await w.shot(`${out}/set-${p}.png`, false); }
  if (w.logs.length) ok('settings console clean', false, w.logs[0].slice(0, 300));
  await w.js(`document.querySelector('[aria-label="Close"]').click()`).catch(() => {});
  writeFileSync(`${tmp}/cmd.txt`, 'quit'); await invoke('discord_do', { action: 'sign-out' });
});

const exported = `${out}/conn.json`; await set({ discord: { enabled: true, clientId: '123456789012345678' } }); await invoke('config_export', { path: exported });
const e = JSON.parse(readFileSync(exported, 'utf8')).settings;
ok('exports carry none of this', !/clientId|lyrics/.test(JSON.stringify(e)) && !e.discord?.enabled && !e.notifications?.enabled, JSON.stringify(e));
await set({ discord: { enabled: false, clientId: '' }, notifications: { enabled: false }, music: { lyrics: false } });
toast('-Clean');
for (const r of await invoke('records_list', { kind: 'widget' })) await invoke('record_delete', { kind: 'widget', id: r.id });
for (const { id, ...data } of kept) await invoke('record_put', { kind: 'widget', id, data });
for (const [n, p] of Object.entries(s)) if (p.logs.length) ok(`${n} console clean`, false, p.logs.slice(0, 3).join(' || ').slice(0, 400));
console.log(fail ? `${fail} failed` : 'all passed');
process.exit(0);
