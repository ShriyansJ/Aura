// Rests the pointer on every dock icon, at its middle and near both edges: the one that grows must be the one that is named.
import { surfaces, sleep } from './cdp.mjs';
const { dock } = await surfaces();
const look = (x, y) => dock.js(`(()=>{const k=[...document.querySelectorAll('[data-icon]')].map(e=>[+(e.style.getPropertyValue('--k')||1),e.getAttribute('aria-label')]);const on=document.elementFromPoint(${x},${y})?.closest('[data-icon]')?.getAttribute('aria-label');const top=k.reduce((a,b)=>b[0]>a[0]?b:a);return {on,top:top[1],k:top[0]}})()`);
await dock.mouse('mouseMoved', 2, 2); await sleep(900);
const rest = await dock.js(`[...document.querySelectorAll('[data-icon]')].map(e=>{const r=e.getBoundingClientRect();return [r.left,r.width,r.top+r.height/2]})`);
let fail = 0;
for (const [x, w, y] of rest) for (const f of [0.15, 0.5, 0.85]) {
  const px = x + w * f;
  await dock.mouse('mouseMoved', px, y); await sleep(420);
  const r = await look(px, y);
  if (r.on !== r.top || r.k < 1.2) { fail++; console.log('FAIL', `${Math.round(px)} (${f})`, `over ${r.on}, grows ${r.top}`, r.k); }
}
await dock.mouse('mouseMoved', 2, 2);
console.log(fail ? `${fail} of ${rest.length * 3} wrong` : `all ${rest.length * 3} passed`); process.exit(0);
