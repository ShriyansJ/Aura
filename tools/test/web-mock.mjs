// Stands in for Spotify's web service and for AURA's release page, so both can be tested without an account or a release.
// It answers as their documentation describes. GET /ctl?{json} changes how it behaves, and returns what it was asked.
import http from 'node:http';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const PORT = 9397, ID = 'a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6', dir = 'tools/out/updates';

// An installer signed with a throwaway key.
mkdirSync(dir, { recursive: true });
const tauri = (...a) => execFileSync(process.execPath, ['node_modules/@tauri-apps/cli/tauri.js', 'signer', ...a], { stdio: 'pipe' });
if (!existsSync(`${dir}/test.key`)) tauri('generate', '--ci', '-p', '', '-w', `${dir}/test.key`);
if (!existsSync(`${dir}/setup.exe.sig`)) { writeFileSync(`${dir}/setup.exe`, Buffer.alloc(3_000_000, 'AURA')); tauri('sign', '-f', `${dir}/test.key`, '-p', '', '--app-version', '9.9.9', `${dir}/setup.exe`); }
const setup = readFileSync(`${dir}/setup.exe`), signature = readFileSync(`${dir}/setup.exe.sig`, 'utf8');

const fresh = () => ({ release: '9.9.9', tamper: false, product: 'premium', active: true, devices: true, listed: true, slow: 0, alive: true });
let set = fresh(), log = [], turn = 0, access = null, refresh = null, challenge = null;
const lists = Array.from({ length: 53 }, (_, i) => ({ uri: `spotify:playlist:${i}`, name: i ? `Mix ${i}` : 'Rainy Evenings', owner: { display_name: 'Robin' }, items: { total: i + 1 }, images: null }));
const song = (n, by, ms = 201000) => ({ uri: `spotify:track:${n}`, name: n, artists: [{ name: by }], duration_ms: ms, album: { images: [] } });

http.createServer((q, a) => {
  const u = new URL(q.url, 'http://x'); let body = '';
  const json = (c, v, h = {}) => { a.writeHead(c, { 'content-type': 'application/json', ...h }); a.end(v === undefined ? '' : JSON.stringify(v)); };
  const no = (c, message, reason, h) => json(c, { error: { status: c, message, reason } }, h);
  q.on('data', (d) => (body += d)); q.on('end', () => {
    if (u.pathname === '/ctl') { const c = JSON.parse(decodeURIComponent(u.search.slice(1)) || '{}'); if (c.reset) { set = fresh(); log = []; } if (c.expire) access = 'gone'; if (c.revoke) refresh = access = 'gone'; if (c.challenge) challenge = c.challenge; Object.assign(set, c); const out = { log, set }; if (c.clear) log = []; return json(200, out); }
    log.push(`${q.method} ${u.pathname}${u.search}`);
    // The release page.
    if (u.pathname === '/latest.json') return set.release === 'none' ? json(404, {}) : json(200, { version: set.release, notes: 'Video wallpapers.\nSpotify playlists.', pub_date: '2027-01-01T00:00:00Z', platforms: { 'windows-x86_64': { url: `http://127.0.0.1:${PORT}/setup.exe`, signature } } });
    if (u.pathname === '/setup.exe') { const b = Buffer.from(setup); if (set.tamper) b[77] ^= 1; a.writeHead(200, { 'content-length': b.length }); return a.end(b); }
    // Signing in. Every lasting key works once, as with the strictest servers.
    if (u.pathname === '/api/token') {
      const p = Object.fromEntries(new URLSearchParams(body)); log.push('TOKEN ' + p.grant_type);
      const good = p.client_id === ID && !('client_secret' in p) && (p.grant_type === 'authorization_code' ? p.code === 'the-code' && /^http:\/\/127\.0\.0\.1:\d+\/callback$/.test(p.redirect_uri) && createHash('sha256').update(p.code_verifier).digest('base64url') === challenge : p.refresh_token === refresh);
      if (!good) return json(400, { error: 'invalid_grant', error_description: 'Invalid refresh token' });
      turn++; access = `access-${turn}`; refresh = `refresh-${turn}`; return json(200, { access_token: access, refresh_token: refresh, token_type: 'Bearer', expires_in: 3600 });
    }
    if (q.headers.authorization !== `Bearer ${access}`) return no(401, 'The access token expired');
    if (!set.listed) return no(403, 'User not registered in the Developer Dashboard');
    if (set.slow) return no(429, 'API rate limit exceeded', undefined, { 'retry-after': String(set.slow) });
    const at = `${q.method} ${u.pathname}`;
    if (at === 'GET /v1/me') return json(200, { display_name: 'Robin', id: 'robin' });
    if (at === 'GET /v1/me/playlists') { const o = +u.searchParams.get('offset'), l = +u.searchParams.get('limit'); return json(200, { items: lists.slice(o, o + l), total: lists.length, next: o + l < lists.length ? 'more' : null }); }
    if (at === 'GET /v1/me/player/queue') return set.active ? json(200, { currently_playing: song('First Light', 'Robin'), queue: [song('Second Rain', 'Sam'), song('Third Star', 'Alex')] }) : json(200, { currently_playing: null, queue: [] });
    if (at === 'GET /v1/me/player/devices') return json(200, { devices: set.devices ? [{ id: 'pc', name: 'Somewhere', type: 'Computer', is_restricted: false }] : [] });
    if (at === 'PUT /v1/me/player/play') { if (set.product !== 'premium') return no(403, 'Player command failed: Premium required', 'PREMIUM_REQUIRED'); if (!set.active && !u.searchParams.get('device_id')) return no(404, 'Player command failed: No active device found', 'NO_ACTIVE_DEVICE'); log.push('PLAY ' + JSON.parse(body).context_uri); a.writeHead(204); return a.end(); }
    no(404, 'Service not found');
  });
}).listen(PORT, '127.0.0.1');
console.log('mock ready');
