'use strict';
// LAN server: static files, track/media API for the editor, and the WebSocket
// game channel. Run `npm start`, open the printed host URL on the TV/laptop,
// and let phones scan the QR code on the host screen.

const http = require('http');
const https = require('https');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const QRCode = require('qrcode');
const { Room } = require('./game');
const tracks = require('./tracks');
const enrich = require('./enrich');
const { getCert } = require('./cert');
const history = require('./history');
const config = require('./config');

const { t } = config;

const PORT = Number(process.env.PORT) || 3000;
// Phones use the HTTPS port for voice guesses (the mic API needs a secure page).
const HTTPS_PORT = Number(process.env.HTTPS_PORT) || PORT + 443;
const PUBLIC = path.join(__dirname, '..', 'public');
// Host key keeps players from opening the editor/track API (which contain the answers).
const HOST_KEY = config.env('KEY') || crypto.randomBytes(3).toString('hex');

const rooms = new Map(); // code -> { room, sockets: Set<ws> }

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.ogv': 'video/ogg', '.webm': 'video/webm',
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.flac': 'audio/flac',
};
const PAGES = { '/': 'index.html', '/host': 'host.html', '/judge': 'judge.html', '/editor': 'editor.html', '/stats': 'stats.html' };

function lanAddresses() {
  return Object.values(os.networkInterfaces()).flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal)
    .map((i) => i.address);
}

function send(res, status, body, type = 'application/json') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function readBody(req, limit = 1e6) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('Body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// Range-aware file streaming so seeking works in <video>.
function streamFile(req, res, file) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, { error: 'not found' });
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    const range = req.headers.range && req.headers.range.match(/bytes=(\d*)-(\d*)/);
    if (range) {
      const start = range[1] ? Number(range[1]) : 0;
      const end = range[2] ? Math.min(Number(range[2]), st.size - 1) : st.size - 1;
      res.writeHead(206, { 'Content-Type': type, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, 'Cache-Control': 'no-store' });
      fs.createReadStream(file, { start, end }).pipe(res);
    } else {
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' });
      fs.createReadStream(file).pipe(res);
    }
  });
}

function isHost(url) {
  return url.searchParams.get('key') === HOST_KEY;
}

async function handleApi(req, res, url) {
  const p = url.pathname;
  if (p === '/api/info') {
    return send(res, 200, { port: PORT, httpsPort: HTTPS_PORT, addresses: lanAddresses(), lang: config.getLang() });
  }
  if (p === '/api/qr') {
    const svg = await QRCode.toString(url.searchParams.get('text') || '', { type: 'svg', margin: 1, color: { dark: '#000', light: '#fff' } });
    return send(res, 200, svg, 'image/svg+xml');
  }
  if (p === '/api/stats') {
    // Titles (hardest ones, which one a record was set on) only for the host.
    return send(res, 200, history.leaderboard({ includeTracks: isHost(url), mode: url.searchParams.get('mode') || null }));
  }
  if (!isHost(url)) return send(res, 403, { error: 'host key required' });

  if (p === '/api/tracks' && req.method === 'GET') return send(res, 200, tracks.load());
  if (p === '/api/tracks' && req.method === 'POST') {
    const body = JSON.parse((await readBody(req)).toString() || '{}');
    return send(res, 200, tracks.upsert(body));
  }
  const m = p.match(/^\/api\/tracks\/([\w-]+)$/);
  if (m && req.method === 'DELETE') { tracks.remove(m[1]); return send(res, 200, { ok: true }); }

  if (p === '/api/media' && req.method === 'GET') {
    const files = fs.existsSync(tracks.MEDIA_DIR)
      ? fs.readdirSync(tracks.MEDIA_DIR).filter((f) => /^(audio|video)\//.test(MIME[path.extname(f).toLowerCase()] || '')) : [];
    return send(res, 200, files);
  }
  if (p === '/api/upload' && req.method === 'POST') {
    const name = path.basename(url.searchParams.get('name') || '').replace(/[^\w.\- ]/g, '_');
    const type = MIME[path.extname(name).toLowerCase()] || '';
    if (!/^(audio|video|image)\//.test(type)) return send(res, 400, { error: 'video, audio or image files only' });
    const data = await readBody(req, 300e6);
    fs.mkdirSync(tracks.MEDIA_DIR, { recursive: true });
    fs.writeFileSync(path.join(tracks.MEDIA_DIR, name), data);
    return send(res, 200, { path: name });
  }
  if (p.startsWith('/api/media/')) {
    return streamFile(req, res, path.join(tracks.MEDIA_DIR, path.basename(decodeURIComponent(p.slice(11)))));
  }
  if (p === '/api/youtube') return send(res, 200, await enrich.youtubeMeta(url.searchParams.get('url') || ''));
  return send(res, 404, { error: 'unknown endpoint' });
}

async function handler(req, res) {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);

    // Clip files: the token changes with every title and only the big screen
    // gets it, so nobody can peek at the next clip from a phone.
    const a = url.pathname.match(/^\/media\/(\w+)\/(\w+)\/(music|scene|famous)$/);
    if (a) {
      const entry = rooms.get(a[1]);
      const room = entry && entry.room;
      if (!room || !room.track || room.clipToken !== a[2]) return send(res, 404, { error: 'not found' });
      const clip = tracks.clipFor(room.track, a[3]);
      if (!clip || clip.type !== 'file') return send(res, 404, { error: 'not found' });
      return streamFile(req, res, clip.file);
    }

    // Picture clues, same idea: /clue/ROOM/TOKEN/INDEX, never the filename.
    const c = url.pathname.match(/^\/clue\/(\w+)\/(\w+)\/(\d)$/);
    if (c) {
      const entry = rooms.get(c[1]);
      const room = entry && entry.room;
      if (!room || !room.track || room.mediaToken !== c[2]) return send(res, 404, { error: 'not found' });
      // Not before its stage: a peek at the title pictures would be a free clue.
      const shown = room.revealed.titlePic || ['reveal', 'gameover'].includes(room.phase) || isHost(url)
        || url.searchParams.get('t') === room.judgeToken;
      if (!shown) return send(res, 404, { error: 'not found' });
      const pic = (room.track.clues || {}).titlePic;
      const file = pic && pic.images && pic.images[Number(c[3])];
      if (!file) return send(res, 404, { error: 'not found' });
      return streamFile(req, res, path.join(tracks.MEDIA_DIR, path.basename(file)));
    }

    const rel = PAGES[url.pathname] || url.pathname.slice(1);
    const file = path.normalize(path.join(PUBLIC, rel));
    if (!file.startsWith(PUBLIC)) return send(res, 403, 'forbidden', 'text/plain');
    fs.readFile(file, (err, data) => {
      if (err) return send(res, 404, 'not found', 'text/plain');
      send(res, 200, data, MIME[path.extname(file)] || 'application/octet-stream');
    });
  } catch (e) {
    send(res, 500, { error: e.message });
  }
}

const server = http.createServer(handler);

// ---------------- WebSocket game channel ----------------

const sockets = new Set(); // every ws, from either listener

function attachWs(srv) {
  new WebSocketServer({ server: srv, path: '/ws' }).on('connection', onConnection);
}
attachWs(server);

function newCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let c;
  do c = Array.from({ length: 4 }, () => A[crypto.randomInt(A.length)]).join('');
  while (rooms.has(c));
  return c;
}

function createRoom() {
  const code = newCode();
  const voiceLang = config.getLang() === 'en' ? 'en-US' : 'es-AR';
  const labels = { teams: [t('Red'), t('Blue'), t('Green'), t('Yellow')], group: t('Together'), you: t('You') };
  const room = new Room({ code, getTracks: () => tracks.load(), settings: { voiceLang }, labels, lang: config.getLang() });
  const entry = { room, sockets: new Set() };
  room.on('state', () => {
    for (const ws of entry.sockets) wsSend(ws, { type: 'state', state: room.view(ws.role) });
  });
  room.on('media', (cmd) => {
    for (const ws of entry.sockets) if (ws.role === 'host') wsSend(ws, { type: 'media', cmd });
  });
  room.on('matchEnd', (summary) => {
    try { history.record(summary); } catch (e) { console.warn(`Could not save match stats: ${e.message}`); }
  });
  rooms.set(code, entry);
  return entry;
}

function wsSend(ws, msg) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
}

function now() {
  return performance.timeOrigin + performance.now();
}

function onConnection(ws) {
  sockets.add(ws);
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }

    // Clock sync (NTP style): reply immediately with the server time.
    if (m.type === 'ping') return wsSend(ws, { type: 'pong', t0: m.t0, ts: now() });

    if (m.type === 'hello') return hello(ws, m);
    const entry = ws.entry;
    if (!entry) return;
    const room = entry.room;

    if (ws.role === 'player') {
      if (m.type === 'buzz') room.buzz(ws.playerId, Number(m.tapAt));
      else if (m.type === 'guess') room.guess(ws.playerId, m.text, m.alternatives);
      else if (m.type === 'pass') room.pass(ws.playerId);
      else if (m.type === 'team') room.setTeam(ws.playerId, m.team);
      else if (m.type === 'ready') room.setReady(ws.playerId, m.ready !== false);
      return;
    }
    // host and judge share the game controls; only the host changes settings and the roster
    const isHost = ws.role === 'host';
    switch (m.type) {
      case 'start': if (!room.start()) wsSend(ws, { type: 'error', error: t('No titles match the current filters') }); break;
      case 'play': room.play(); break;
      case 'replay': room.replay(); break;
      case 'award': room.award(m.target ?? null); break;
      case 'adjust': room.adjust(m.target, m.delta); break;
      case 'skip': room.skip(); break;
      case 'next': room.next(); break;
      case 'judge': room.judge(!!m.correct, m.count); break;
      case 'end': room.endGame(); break;
      case 'settings': if (isHost) room.updateSettings(m.patch); break;
      case 'clipFailed': {
        const f = isHost && room.clipFailed(m.id);
        if (f) console.warn(`  ⚠ ${t('Clip did not play: {title} · {stage} · {source}', { title: f.title, stage: f.stage, source: f.clip.videoId ? `https://youtu.be/${f.clip.videoId}` : f.clip.file })}`);
        break;
      }
      case 'lobby': if (isHost) room.backToLobby(); break;
      case 'kick': if (isHost) room.kick(m.id); break;
      case 'setTeam': if (isHost) room.setTeam(m.id, m.team); break;
      case 'releaseJudge':
        if (!isHost) break;
        for (const s of [...entry.sockets]) if (s.role === 'judge') { wsSend(s, { type: 'error', error: t('The host freed the judge seat.') }); s.close(); }
        room.releaseJudge();
        break;
    }
  });

  ws.on('close', () => {
    sockets.delete(ws);
    const e = ws.entry;
    if (!e) return;
    e.sockets.delete(ws);
    if (ws.role === 'player') {
      const still = [...e.sockets].some((s) => s.playerId === ws.playerId);
      if (!still) e.room.setConnected(ws.playerId, false);
    }
    if (ws.role === 'judge' && ![...e.sockets].some((s) => s.role === 'judge')) {
      e.room.setJudge(ws.judgeName, false);
    }
  });
}

function hello(ws, m) {
  if (m.role === 'host') {
    if (m.key !== HOST_KEY) return wsSend(ws, { type: 'error', error: t('Wrong host key. Use the URL printed by the server.') });
    const entry = rooms.get(String(m.room || '').toUpperCase()) || createRoom();
    ws.role = 'host';
    ws.entry = entry;
    entry.sockets.add(ws);
    wsSend(ws, { type: 'welcome', role: 'host', room: entry.room.code });
    return wsSend(ws, { type: 'state', state: entry.room.view(ws.role) });
  }
  const entry = rooms.get(String(m.room || '').toUpperCase());
  if (!entry) return wsSend(ws, { type: 'error', error: t('Room not found. Check the code on the big screen.') });
  if (m.role === 'judge') {
    // The judge sees every answer, so they need the private link from the big screen.
    if (m.token !== entry.room.judgeToken) return wsSend(ws, { type: 'error', error: t('This judge link is not valid. Open the judge QR on the big screen again.') });
    const claim = entry.room.claimJudgeSeat(m.seat);
    if (!claim.ok) {
      return wsSend(ws, { type: 'error', error: t('There’s already a judge in this room. Only one judge is allowed.') });
    }
    // Same judge reconnecting: drop the stale connection so there's never two.
    for (const s of [...entry.sockets]) if (s.role === 'judge') { entry.sockets.delete(s); s.terminate(); }
    ws.role = 'judge';
    ws.entry = entry;
    ws.judgeName = m.name;
    entry.sockets.add(ws);
    entry.room.setJudge(m.name, true);
    wsSend(ws, { type: 'welcome', role: 'judge', room: entry.room.code, seat: claim.seat });
    return wsSend(ws, { type: 'state', state: entry.room.view('judge') });
  }
  const p = entry.room.join(m.name, m.token);
  ws.role = 'player';
  ws.entry = entry;
  ws.playerId = p.id;
  entry.sockets.add(ws);
  wsSend(ws, { type: 'welcome', role: 'player', room: entry.room.code, playerId: p.id, token: p.token, name: p.name, color: p.color });
  wsSend(ws, { type: 'state', state: entry.room.view('player') });
}

// Drop phones whose connection silently died (screen locked, Wi-Fi roam).
setInterval(() => {
  for (const ws of sockets) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 5000).unref();

async function startHttps() {
  try {
    const { key, cert } = await getCert(lanAddresses());
    const secure = https.createServer({ key, cert }, handler);
    attachWs(secure);
    await new Promise((resolve, reject) => secure.once('error', reject).listen(HTTPS_PORT, '0.0.0.0', resolve));
    return true;
  } catch (e) {
    console.warn(t('HTTPS disabled ({msg}): voice answers won’t be available.', { msg: e.message }));
    return false;
  }
}

async function main() {
  await config.chooseLanguage();
  server.listen(PORT, '0.0.0.0', async () => {
    const secure = await startHttps();
    const ip = lanAddresses()[0] || 'localhost';
    const pad = (label) => `  ${label}`.padEnd(32);
    console.log(`\n🎬 ${t('La Pista Movies is running ({lang}): {n} titles from {file}', { lang: config.LANGS[config.getLang()], n: tracks.load().length, file: tracks.DATA_FILE })}`);
    console.log(`\n${pad(t('Big screen (host):'))}http://${ip}:${PORT}/host?key=${HOST_KEY}`);
    console.log(`${pad(t('Title editor:'))}http://${ip}:${PORT}/editor?key=${HOST_KEY}`);
    console.log(`${pad(t('Players (phones):'))}http://${ip}:${PORT}/   ${t('(or scan the QR code on the big screen)')}`);
    if (secure) console.log(`${pad(t('Voice mode phones:'))}https://${ip}:${HTTPS_PORT}/   ${t('(accept the certificate warning once)')}`);
    const others = lanAddresses().slice(1);
    if (others.length) console.log(`\n  ${t('Other addresses:')} ${others.join(', ')}`);
    console.log('');
  });
}

if (require.main === module) main();

module.exports = { server, rooms, HOST_KEY };
