// Sweeps the pointer quickly over the dock and along the screen edge, and checks that icon sizes stay sensible.
import { surfaces, sleep } from './cdp.mjs';
const { dock } = await surfaces();
let fail = 0;
const ok = (n, g, x = '') => { if (!g) fail++; console.log(g ? 'ok  ' : 'FAIL', n, g ? '' : x); };
const info = () => dock.js(`(()=>{const g=document.querySelector('.glass').getBoundingClientRect();return {x:g.x,w:g.width,top:g.top,bottom:g.bottom,H:innerHeight,magnify:1.3,size:Math.min(...[...document.querySelectorAll('[data-icon]')].map(e=>e.offsetWidth))}})()`);
// Another test may have left the pointer on the dock.
await dock.mouse('mouseMoved', 2, 2); await sleep(900);
const rest = await info();
// Records every painted frame, so nothing between two checks is missed.
const record = () => dock.js(`(()=>{window.rec=[];const f=()=>{if(!window.rec)return;const g=document.querySelector('.glass').getBoundingClientRect();rec.push([Math.round(g.width*10)/10,...[...document.querySelectorAll('[data-icon]')].map(e=>+(e.style.getPropertyValue('--k')||1))]);requestAnimationFrame(f)};f()})()`);
const stop = () => dock.js(`(()=>{const r=window.rec;window.rec=null;return r})()`);
async function sweep(y, n, step) {
  await record();
  for (let i = 0; i < n; i++) { const x = rest.x + 20 + ((i * step) % (rest.w - 40)); dock.mouse('mouseMoved', x, y); await sleep(3); }
  return stop();
}
const range = (r) => { const k = r.flatMap((f) => f.slice(1)); return [Math.min(...k), Math.max(...k)]; };
for (const [name, y] of [['across the icons', (rest.top + rest.bottom) / 2], ['against the screen edge', rest.H - 1]]) {
  const r = await sweep(y, 160, 61);
  const [lo, hi] = range(r);
  ok(`no icon shrinks or overshoots sweeping ${name}`, lo >= 0.999 && hi <= rest.magnify + 0.001, `${lo.toFixed(3)} to ${hi.toFixed(3)}`);
  // A steady pointer must hold a steady dock.
  await dock.mouse('mouseMoved', rest.x + rest.w / 2, y); await sleep(700); await record();
  for (let i = 0; i < 60; i++) { dock.mouse('mouseMoved', rest.x + rest.w / 2 + (i % 2), y - (i % 2)); await sleep(4); }
  const s = await stop(); const w = s.map((f) => f[0]);
  ok(`sizes hold still while the pointer trembles ${name}`, Math.max(...w) - Math.min(...w) < 3, `${Math.min(...w)} to ${Math.max(...w)}`);
  ok(`the icon under the pointer is enlarged ${name}`, Math.max(...s.at(-1).slice(1)) > 1 + (rest.magnify - 1) * 0.8, String(Math.max(...s.at(-1).slice(1))));
}
await dock.mouse('mouseMoved', 2, 2); await sleep(900);
const end = await info();
ok('everything returns to its size', end.w === rest.w && end.size === rest.size, JSON.stringify(end));
console.log(fail ? `${fail} failed` : 'all passed'); process.exit(0);
