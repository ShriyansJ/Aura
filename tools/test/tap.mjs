// Right-clicks a dock icon and closes the menu again.
import { surfaces, sleep } from './cdp.mjs';
const { dock } = await surfaces();
await dock.press('[data-icon]', 'right'); await sleep(250); await dock.click(300, 20); process.exit(0);
