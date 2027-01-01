// Pictures of every theme's desktop and every settings page. Usage: node tour.mjs <dir> [themes|pages]
import { surfaces, sleep } from './cdp.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
const [out, what = 'themes'] = process.argv.slice(2);
const s = await surfaces();
const invoke = (cmd, a = {}) => s.desktop.js(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(cmd)}, ${JSON.stringify(a)})`);
if (what === 'themes') {
  const was = (await invoke('settings_get')).theme;
  const ids = JSON.parse(readFileSync(new URL('../../shared/themes.json', import.meta.url))).map((t) => t.id);
  const files = {};
  await s.notch.mouse('mouseMoved', 480, 2);
  for (const id of ids) {
    const t = Date.now();
    await invoke('settings_patch', { patch: { theme: id } });
    await sleep(1500);
    files[id] = Object.values(await invoke('wallpaper_current'))[0].file;
    await Promise.all(['desktop', 'dock', 'notch', 'companion', 'fx'].map((n) => s[n].shot(`${out}/${id}-${n}.png`)));
    files[id + ':at'] = await s.companion.js(`window.__TAURI_INTERNALS__.invoke('companion_spot')`);
  }
  await invoke('settings_patch', { patch: { theme: was } });
  await s.notch.mouse('mouseMoved', 5, 400);
  writeFileSync(`${out}/files.json`, JSON.stringify(files));
} else {
  const n = await s.settings.js(`document.querySelectorAll('nav button').length`);
  for (let i = 0; i < n; i++) {
    await s.settings.js(`document.querySelectorAll('nav button')[${i}].click()`);
    await sleep(450);
    const size = await s.settings.js(`(()=>{const m=document.querySelector('main');return [m.scrollHeight, m.clientHeight, m.scrollWidth>m.clientWidth, document.querySelectorAll('nav button')[${i}].innerText]})()`);
    console.log(i, size.join(' '));
    await s.settings.shot(`${out}/page-${String(i).padStart(2, '0')}.png`, false);
  }
}
for (const [n, p] of Object.entries(s)) if (p.logs.length) console.log(n, p.logs.slice(0, 4));
process.exit(0);
