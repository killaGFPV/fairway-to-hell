import { readFile, stat } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { WebSocketServer } from 'ws';
import { Hub } from './hub.mjs';
import { CourseStore } from './store.mjs';
import { RecordStore } from './records.mjs';

/**
 * The multiplayer server as middleware: the course library (HTTP, /api/courses), the room relay (WebSocket, /ws)
 * and, when `staticDir` is given, the built game itself. The Vite dev server mounts the same thing, so
 * `npm run dev` and `npm run server` behave identically for players.
 */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.glb': 'model/gltf-binary', '.wasm': 'application/wasm', '.txt': 'text/plain', '.webmanifest': 'application/manifest+json' };
// sent gzipped to browsers that accept it (the models and scripts shrink to a third or less: a lot for a phone); compressed once and kept
const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.glb', '.svg', '.txt', '.webmanifest']);
const MAX_BODY = 64 * 1024;
const MAX_MSG = 16 * 1024;

export function createApp({ dataFile = null, recordsFile = null, staticDir = null, log = () => {}, hub = null, store = null, records = null, postLimit = [30, 10 * 60 * 1000] } = {}) {
  hub = hub || new Hub({ log });
  store = store || new CourseStore(dataFile);
  records = records || new RecordStore(recordsFile || (dataFile ? dataFile.replace(/[^/\\]*$/, 'records.json') : null));

  // posting a record is limited per address (behind a proxy the first X-Forwarded-For hop is the player), so one browser cannot flood the boards
  const posts = new Map();
  const tooMany = (req) => {
    const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '?').split(',')[0].trim();
    const now = Date.now(), win = posts.get(ip)?.filter((t) => now - t < postLimit[1]) || [];
    win.push(now); posts.set(ip, win);
    if (posts.size > 5000) for (const [k, v] of posts) if (!v.some((t) => now - t < postLimit[1])) posts.delete(k);
    return win.length > postLimit[0];
  };

  const cors = (res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'content-type,x-fth-token');
  };
  const json = (res, code, body) => { cors(res); res.statusCode = code; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); };
  const readBody = (req) => new Promise((ok, fail) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > MAX_BODY) { fail(new Error('Request too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { ok(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { fail(new Error('Invalid JSON')); } });
    req.on('error', fail);
  });

  async function api(req, res, path) {
    const token = String(req.headers['x-fth-token'] || '');
    try {
      if (req.method === 'OPTIONS') { cors(res); res.statusCode = 204; return res.end(); }
      if (path === '/api/health') return json(res, 200, { ok: true, rooms: hub.rooms.size, courses: store.items.size, boards: records.courses.size });
      if (path === '/api/records' && req.method === 'GET') return json(res, 200, { courses: records.list() });
      if (path === '/api/records' && req.method === 'POST') {
        if (tooMany(req)) return json(res, 429, { error: 'Too many records posted: try again in a few minutes' });
        const b = await readBody(req);
        return json(res, 200, records.add(b.course, b.record));
      }
      const rm = /^\/api\/records\/([0-9a-f]{8})$/.exec(path);
      if (rm && req.method === 'GET') { const v = records.get(rm[1]); return v ? json(res, 200, v) : json(res, 404, { error: 'No records for that course yet' }); }
      if (path === '/api/courses' && req.method === 'GET') return json(res, 200, { courses: store.list(token) });
      if (path === '/api/courses' && req.method === 'POST') {
        const b = await readBody(req);
        return json(res, 200, store.put(b.course, b.author, token));
      }
      const m = /^\/api\/courses\/([0-9a-f]{8})$/.exec(path);
      if (m && req.method === 'GET') { const e = store.get(m[1], token); return e ? json(res, 200, e) : json(res, 404, { error: 'No such course' }); }
      if (m && req.method === 'DELETE') {
        const r = store.remove(m[1], token);
        return json(res, r === 'ok' ? 200 : r === 'missing' ? 404 : 403, r === 'ok' ? { ok: true } : { error: r === 'missing' ? 'No such course' : 'Only the publisher can remove a course' });
      }
      return json(res, 404, { error: 'Not found' });
    } catch (e) { return json(res, 400, { error: e.message }); }
  }

  const gzipped = new Map();                   // file -> { mtime, gzipped bytes }
  async function serveStatic(req, res, path) {
    const root = resolve(staticDir);
    let file = normalize(join(root, path === '/' ? 'index.html' : decodeURIComponent(path)));
    if (file !== root && !file.startsWith(root + sep)) { res.statusCode = 403; return res.end('Forbidden'); }
    try { if ((await stat(file)).isDirectory()) file = join(file, 'index.html'); } catch { file = join(root, 'index.html'); }   // unknown path: the game
    try {
      let data = await readFile(file);
      const ext = extname(file).toLowerCase();
      res.setHeader('content-type', MIME[ext] || 'application/octet-stream');
      if (file.includes(`${sep}assets${sep}`)) res.setHeader('cache-control', 'public, max-age=31536000, immutable');
      if (COMPRESSIBLE.has(ext)) {
        res.setHeader('vary', 'accept-encoding');
        if (data.length > 1024 && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) {
          const m = (await stat(file)).mtimeMs;
          let c = gzipped.get(file);
          if (!c || c.m !== m) { c = { m, buf: gzipSync(data, { level: 6 }) }; gzipped.set(file, c); }
          data = c.buf; res.setHeader('content-encoding', 'gzip');
        }
      }
      res.setHeader('content-length', data.length);
      res.end(req.method === 'HEAD' ? undefined : data);
    } catch { res.statusCode = 404; res.end('Not found'); }
  }

  /** (req, res, next) middleware: handles /api, passes everything else on (or serves the built game). */
  function handle(req, res, next) {
    const path = (req.url || '/').split('?')[0];
    if (path.startsWith('/api/')) { api(req, res, path); return; }
    if (staticDir && (req.method === 'GET' || req.method === 'HEAD')) { serveStatic(req, res, path); return; }
    if (next) next(); else { res.statusCode = 404; res.end('Not found'); }
  }

  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MSG });
  wss.on('connection', (ws) => {
    const client = hub.connect({ send: (o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); } });
    ws.on('message', (data) => {
      let msg; try { msg = JSON.parse(data.toString()); } catch { return; }
      try { hub.handle(client, msg); } catch (e) { log('handler error', e); }
    });
    ws.on('close', () => hub.disconnect(client));
    ws.on('error', () => {});
    ws.isAlive = true; ws.on('pong', () => { ws.isAlive = true; });
  });
  // drop connections that went silent (closed laptop, dead wifi) so their room does not wait on them forever
  const beat = setInterval(() => { for (const ws of wss.clients) { if (!ws.isAlive) { ws.terminate(); continue; } ws.isAlive = false; ws.ping(); } }, 20000);
  beat.unref?.();

  /** Attach the WebSocket endpoint (/ws) to an http.Server. Other upgrades (Vite's hot reload) are left alone unless strict. */
  function attach(httpServer, { strict = false } = {}) {
    httpServer.on('upgrade', (req, socket, head) => {
      if ((req.url || '').split('?')[0] !== '/ws') { if (strict) socket.destroy(); return; }
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
    });
  }

  return { hub, store, records, handle, attach, wss, close() { clearInterval(beat); store.flush(); records.flush(); wss.close(); } };
}

