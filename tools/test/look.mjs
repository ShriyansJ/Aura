// Saves a picture of every surface plus console errors. Usage: node look.mjs <outdir>
import { surfaces } from './cdp.mjs';
const out = process.argv[2];
const s = await surfaces();
for (const [n, p] of Object.entries(s)) { await p.shot(`${out}/${n.replace(/[^\w-]/g, '_')}.png`, n !== 'settings'); console.log(n, await p.js('innerWidth+"x"+innerHeight+" "+document.body.innerText.slice(0,160).replace(/\\n+/g," | ")'), p.logs); p.close(); }
