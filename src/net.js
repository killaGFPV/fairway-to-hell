/**
 * Client side of the multiplayer server: a small WebSocket wrapper (rooms, poses, scores), a clock that agrees with
 * the server's, and the HTTP course library. The server address is whatever the page was loaded from unless the
 * player types another one, so a friend who opens your link is already pointed at the right place.
 */
const LS = (typeof localStorage !== 'undefined') ? localStorage : null;
const lsGet = (k, d = '') => { try { return LS?.getItem(k) ?? d; } catch { return d; } };
const lsSet = (k, v) => { try { LS?.setItem(k, v); } catch { /* private mode */ } };

/** A private token that identifies this browser as the publisher of the courses it shares. */
let memToken = null;           // also kept in memory: storage can be unavailable (private windows) and the token must not change mid-session
export function clientToken() {
  let t = memToken || lsGet('fth_token');
  if (!t || t.length < 16) {
    const a = new Uint8Array(16);
    (globalThis.crypto || { getRandomValues: (x) => x.map(() => Math.random() * 256) }).getRandomValues(a);
    t = [...a].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  memToken = t; lsSet('fth_token', t);
  return t;
}

/** "", "myhost:8080", "http://host:8080", "wss://host/ws" -> { http, ws } base URLs. Empty means the page's own origin. */
export function serverUrls(input = '', loc = (typeof location !== 'undefined' ? location : { protocol: 'http:', host: 'localhost' })) {
  let s = String(input || '').trim().replace(/\/+$/, '').replace(/\/ws$/, '');
  if (!s) s = `${loc.protocol}//${loc.host}`;
  else if (!/^[a-z]+:\/\//i.test(s)) s = `${loc.protocol === 'https:' ? 'https' : 'http'}://${s}`;
  const u = new URL(s);
  const secure = u.protocol === 'https:' || u.protocol === 'wss:';
  return { http: `${secure ? 'https' : 'http'}://${u.host}`, ws: `${secure ? 'wss' : 'ws'}://${u.host}/ws`, host: u.host };
}

export class Net {
  constructor() {
    this.ws = null; this.id = null; this.name = ''; this.connected = false; this.look = null;
    this.handlers = new Map();
    this.offset = 0; this.bestRtt = Infinity; this.pingN = 0; this.pingTimer = null;
    this.urls = null;
  }

  on(type, fn) { (this.handlers.get(type) || this.handlers.set(type, []).get(type)).push(fn); return () => this.off(type, fn); }
  off(type, fn) { const a = this.handlers.get(type); if (a) { const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); } }
  emit(type, msg) { for (const fn of [...(this.handlers.get(type) || [])]) fn(msg); for (const fn of [...(this.handlers.get('*') || [])]) fn(msg); }

  /** Server time (ms since epoch) as best we can tell: our clock plus the offset measured against the server. */
  serverNow() { return Date.now() + this.offset; }

  connect(serverInput, name, look = null, timeoutMs = 6000) {
    this.close();
    this.urls = serverUrls(serverInput);
    return new Promise((resolve, reject) => {
      let settled = false;
      const done = (fn, v) => { if (!settled) { settled = true; clearTimeout(timer); fn(v); } };
      const ws = new WebSocket(this.urls.ws);
      this.ws = ws;
      const timer = setTimeout(() => { try { ws.close(); } catch { /* ignore */ } done(reject, new Error(`No answer from ${this.urls.host}`)); }, timeoutMs);
      ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', name, look }));
      ws.onerror = () => done(reject, new Error(`Could not reach ${this.urls.host}`));
      ws.onclose = () => {
        const was = this.connected;
        this.connected = false; clearInterval(this.pingTimer);
        if (ws === this.ws) { this.ws = null; if (was) this.emit('closed', { t: 'closed' }); }
        done(reject, new Error(`Connection to ${this.urls.host} closed`));
      };
      ws.onmessage = (e) => {
        let m; try { m = JSON.parse(e.data); } catch { return; }
        if (m.t === 'welcome') {
          this.id = m.id; this.name = m.name; this.connected = true;
          this.offset = m.s - Date.now();                          // a first guess; refined by the pings below
          this.bestRtt = Infinity; this.pingN = 0;
          for (let i = 0; i < 4; i++) setTimeout(() => this.ping(), i * 120);
          clearInterval(this.pingTimer); this.pingTimer = setInterval(() => this.ping(), 15000);
          done(resolve, m);
        } else if (m.t === 'pong') this.onPong(m);
        this.emit(m.t, m);
      };
    });
  }

  ping() { this.pingN++; this.send({ t: 'ping', c: Date.now() }); }
  onPong(m) {
    const now = Date.now(), rtt = now - m.c;
    if (rtt <= this.bestRtt + 5) { this.bestRtt = Math.min(this.bestRtt, rtt); this.offset = m.s + rtt / 2 - now; }   // the quickest round trip is the most trustworthy
  }

  send(msg) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(msg)); }
  close() { clearInterval(this.pingTimer); if (this.ws) { const w = this.ws; this.ws = null; this.connected = false; try { w.close(); } catch { /* ignore */ } } }
}

// ---- course library (HTTP) --------------------------------------------------------------------------
export class Library {
  constructor(serverInput = '') { this.setServer(serverInput); }
  setServer(input) { this.urls = serverUrls(input); }

  async call(path, opts = {}) {
    let r;
    try {
      r = await fetch(this.urls.http + path, { ...opts, headers: { 'content-type': 'application/json', 'x-fth-token': clientToken(), ...(opts.headers || {}) } });
    } catch { throw new Error(`Could not reach ${this.urls.host} – is the game server running?`); }
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(body.error || `Server said ${r.status}`);
    return body;
  }

  async list() { return (await this.call('/api/courses')).courses; }
  async get(id) { return this.call('/api/courses/' + encodeURIComponent(id)); }
  async publish(course, author) { return this.call('/api/courses', { method: 'POST', body: JSON.stringify({ course, author }) }); }
  async remove(id) { return this.call('/api/courses/' + encodeURIComponent(id), { method: 'DELETE' }); }

  // the online leaderboards (see src/records.js)
  async recordCourses() { return (await this.call('/api/records')).courses; }
  async recordsFor(key) { return this.call('/api/records/' + encodeURIComponent(key)); }
  async postRecord(course, record) { return this.call('/api/records', { method: 'POST', body: JSON.stringify({ course, record }) }); }
}

export const settings = {
  get name() { return lsGet('fth_name', ''); }, set name(v) { lsSet('fth_name', v); },
  get server() { return lsGet('fth_server', ''); }, set server(v) { lsSet('fth_server', v); },
};
