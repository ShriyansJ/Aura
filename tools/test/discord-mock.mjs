// Stands in for the Discord app and its sign-in server, so the connection can be tested without an account.
// It answers as Discord's RPC documentation describes. GET /do?evt=..&data=.. on the HTTP port sends an event.
import net from 'node:net';
import http from 'node:http';
import { createHash } from 'node:crypto';
const PIPE = '\\\\.\\pipe\\aura-mock-0', PORT = 9390, ID = '123456789012345678';
let sock = null, challenge = '', approve = true, tokenOk = 'first', settings = { mute: false, deaf: false }, call = true;
const log = [];
const who = (id, nick, o = {}) => ({ voice_state: { mute: false, deaf: false, self_mute: false, self_deaf: false, suppress: false, ...o }, user: { id, username: nick.toLowerCase(), avatar: null }, nick });
const people = [who('1', 'Robin'), who('2', 'Sam'), who('3', 'Alex', { self_mute: true })];
const channel = () => call && { id: '900', name: 'Lounge', type: 2, guild_id: '800', voice_states: people };
const send = (op, v) => { const b = Buffer.from(JSON.stringify(v)); const h = Buffer.alloc(8); h.writeUInt32LE(op, 0); h.writeUInt32LE(b.length, 4);
  // Split on purpose: real pipes deliver frames in pieces.
  sock?.write(Buffer.concat([h, b.subarray(0, 5)])); sock?.write(b.subarray(5)); };
const event = (evt, data) => send(1, { cmd: 'DISPATCH', evt, data });
function on(m) {
  log.push(m.cmd + (m.evt ? ':' + m.evt : ''));
  const r = (data, evt = null) => send(1, { cmd: m.cmd, nonce: m.nonce, evt, data });
  const no = (code, message) => r({ code, message }, 'ERROR');
  switch (m.cmd) {
    case 'AUTHORIZE': challenge = m.args.code_challenge; return setTimeout(() => (approve ? r({ code: 'the-code' }) : no(5000, 'The user denied the request')), 900);
    case 'AUTHENTICATE': return m.args.access_token === tokenOk ? r({ user: { id: '1', username: 'robin', global_name: 'Robin' }, scopes: [] }) : no(4009, 'Invalid token');
    case 'GET_VOICE_SETTINGS': return r(settings);
    case 'SET_VOICE_SETTINGS': Object.assign(settings, m.args); r(settings); return event('VOICE_SETTINGS_UPDATE', settings);
    case 'GET_SELECTED_VOICE_CHANNEL': return r(channel() || null);
    case 'GET_GUILD': return r({ id: '800', name: 'Friends' });
    case 'SELECT_VOICE_CHANNEL': call = false; r(null); return event('VOICE_CHANNEL_SELECT', { channel_id: null, guild_id: null });
    default: return r({ evt: m.evt });
  }
}
net.createServer((s) => {
  sock = s; let b = Buffer.alloc(0);
  s.on('error', () => {}); s.on('close', () => { if (sock === s) sock = null; });
  s.on('data', (d) => { b = Buffer.concat([b, d]);
    while (b.length >= 8 && b.length >= 8 + b.readUInt32LE(4)) { const op = b.readUInt32LE(0), n = b.readUInt32LE(4), v = JSON.parse(b.subarray(8, 8 + n)); b = b.subarray(8 + n);
      if (op === 0) { log.push('HANDSHAKE'); if (v.client_id !== ID) { send(2, { code: 4000, message: 'Invalid Client ID' }); s.end(); } else event('READY', { v: 1 }); } else if (op === 1) on(v); } });
}).listen(PIPE);
http.createServer((q, a) => {
  const u = new URL(q.url, 'http://x'); let body = '';
  q.on('data', (d) => (body += d)); q.on('end', () => {
    const p = Object.fromEntries(new URLSearchParams(body)); const json = (c, v) => { a.writeHead(c, { 'content-type': 'application/json' }); a.end(JSON.stringify(v)); };
    if (u.pathname === '/token') {
      log.push('TOKEN:' + p.grant_type);
      if (p.grant_type === 'authorization_code') { const ok = p.code === 'the-code' && p.client_id === ID && !('client_secret' in p) && createHash('sha256').update(p.code_verifier).digest('base64url') === challenge; return ok ? json(200, { access_token: 'first', refresh_token: 'again' }) : json(400, { error: 'invalid_grant' }); }
      if (p.refresh_token === 'again') { tokenOk = 'second'; return json(200, { access_token: 'second', refresh_token: 'again2' }); }
      return json(400, { error: 'invalid_grant', error_description: 'Refresh token expired' });
    }
    if (u.pathname === '/do') event(u.searchParams.get('evt'), JSON.parse(u.searchParams.get('data')));
    if (u.pathname === '/call') { call = u.searchParams.get('on') === '1'; event('VOICE_CHANNEL_SELECT', { channel_id: call ? '900' : null, guild_id: call ? '800' : null }); }
    if (u.pathname === '/approve') approve = u.searchParams.get('on') === '1';
    if (u.pathname === '/reset') { log.length = 0; settings = { mute: false, deaf: false }; approve = call = true; tokenOk = 'first'; }
    if (u.pathname === '/expire') { tokenOk = 'never'; }
    if (u.pathname === '/drop') sock?.destroy();
    json(200, { log, settings, connected: !!sock });
  });
}).listen(PORT, '127.0.0.1');
console.log('mock ready');
