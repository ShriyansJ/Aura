// Drives the running debug app over the WebView2 debugging port, so tests never move the real mouse.
const PORT = process.env.AURA_DEBUG_PORT ?? 9333;
export async function targets() {
  const r = await fetch(`http://127.0.0.1:${PORT}/json`);
  return (await r.json()).filter((t) => t.type === 'page');
}
export async function attach(t) {
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((ok, no) => ((ws.onopen = ok), (ws.onerror = no)));
  let id = 0;
  const wait = new Map();
  const logs = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id) wait.get(m.id)?.(m), wait.delete(m.id);
    else if (m.method === 'Runtime.exceptionThrown') logs.push('EXC ' + (m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text));
    else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') logs.push('ERR ' + m.params.args.map((a) => a.value ?? a.description).join(' '));
    else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') logs.push('LOG ' + m.params.entry.text + ' ' + (m.params.entry.url ?? ''));
  };
  const send = (method, params = {}) => new Promise((ok, no) => {
    const i = ++id;
    const to = setTimeout(() => no(new Error(`timeout ${method}`)), 15000);
    wait.set(i, (m) => (clearTimeout(to), m.error ? no(new Error(m.error.message)) : ok(m.result)));
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  await send('Runtime.enable');
  await send('Log.enable');
  const js = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? String(r.exceptionDetails.exception?.value ?? r.exceptionDetails.text));
    return r.result.value;
  };
  const mouse = (type, x, y, o = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: 'none', ...o });
  const click = async (x, y, button = 'left') => {
    await mouse('mouseMoved', x, y);
    await mouse('mousePressed', x, y, { button, clickCount: 1 });
    await mouse('mouseReleased', x, y, { button, clickCount: 1 });
  };
  const at = (sel) => js(`(()=>{const e=${sel.startsWith('(') ? sel : `document.querySelector(${JSON.stringify(sel)})`};if(!e)return null;e.scrollIntoView?.({block:'nearest'});const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2,r.width,r.height]})()`);
  const press = async (sel, button) => {
    const p = await at(sel);
    if (!p) throw new Error('not found: ' + sel);
    await click(p[0], p[1], button);
  };
  const shot = async (path, clear = true) => {
    if (clear) await send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
    const r = await send('Page.captureScreenshot', { format: 'png' });
    (await import('node:fs')).writeFileSync(path, Buffer.from(r.data, 'base64'));
  };
  return { send, js, mouse, click, press, at, shot, logs, type: (text) => send('Input.insertText', { text }), key: async (key, code = key, vk = 0) => { for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: vk, ...(key === 'Enter' && type === 'keyDown' ? { text: '\r' } : {}) }); }, close: () => ws.close() };
}
/** Attaches to every surface, keyed by name. */
export async function surfaces() {
  const out = {};
  for (const t of await targets()) {
    // A window can close while being attached to.
    const p = await Promise.race([attach(t), sleep(1500)]).catch(() => null);
    const name = await p?.js('window.__AURA__?.app ?? window.__AURA__?.surface').catch(() => null);
    if (name) out[name] = p;
  }
  return out;
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
