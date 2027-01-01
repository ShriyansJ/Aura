import { surfaces } from './cdp.mjs';
const s = await surfaces(); const p = s[process.argv[2]];
console.log(JSON.stringify(await p.js(process.argv[3]), null, 1), p.logs); process.exit(0);
