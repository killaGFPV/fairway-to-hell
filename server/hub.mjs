import { sanitizeCourse } from '../src/courses.js';
import { cleanWeather } from '../src/weather.js';
import { Scoreboard, MODES, PLAYER_COLORS } from '../src/versus.js';
import { sanitizeLook, defaultLook } from '../src/looks.js';

/**
 * Room hub: everything the multiplayer server knows, with no transport attached. A "client" is any object with
 * `send(obj)`; the WebSocket layer (app.mjs) and the tests both drive it the same way.
 *
 * The server never simulates golf. Each player plays their own copy of the (deterministic) course; the hub keeps the
 * lobby, relays what each golfer is doing so rivals can watch, and keeps the official scorecard (versus.js).
 */
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';          // no I/O: they look like 1/0
const MAX_NAME = 16;
const POSE_NUM = ['h', 'x', 'z', 'yw', 'b', 'th', 'ws', 'bx', 'by', 'bz', 'st'];
const POSE_FLAG = ['bs', 'cel', 'dead', 'bh', 'd'];
const POSE_PER_SEC = 40;

const cleanName = (s) => String(s ?? '').replace(/[\u0000-\u001f<>&"'`]/g, '').trim().slice(0, MAX_NAME);
const num = (v, lim = 1e5) => (Number.isFinite(+v) ? Math.max(-lim, Math.min(lim, +v)) : 0);

export class Hub {
  constructor({ now = () => Date.now(), rng = Math.random, log = () => {} } = {}) {
    this.now = now; this.rng = rng; this.log = log;
    this.rooms = new Map();
    this.clients = new Set();
    this.nextId = 1;
  }

  // ---- connection lifecycle ------------------------------------------------------------------
  connect(client) {
    client.id = 'p' + this.nextId++;
    client.name = `Golfer ${client.id.slice(1)}`; client.look = defaultLook();
    client.room = null; client.bucket = POSE_PER_SEC; client.bucketT = this.now();
    this.clients.add(client);
    return client;
  }

  disconnect(client) {
    this.clients.delete(client);
    this.leaveRoom(client, 'disconnected');
  }

  // ---- inbound messages ----------------------------------------------------------------------
  handle(client, msg) {
    if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') return this.err(client, 'bad_msg', 'Malformed message');
    switch (msg.t) {
      case 'hello': return this.onHello(client, msg);
      case 'ping': return client.send({ t: 'pong', c: msg.c, s: this.now() });
      case 'list': return client.send({ t: 'rooms', rooms: this.publicRooms() });
      case 'create': return this.onCreate(client, msg);
      case 'join': return this.onJoin(client, msg);
      case 'config': return this.onConfig(client, msg);
      case 'start': return this.onStart(client);
      case 'again': return this.onAgain(client);
      case 'leave': return this.leaveRoom(client, 'left');
      case 'pose': return this.onPose(client, msg);
      case 'hole': return this.onHole(client, msg);
      default: return this.err(client, 'bad_msg', `Unknown message ${msg.t}`);
    }
  }

  err(client, code, text) { client.send({ t: 'error', code, msg: text }); }

  onHello(c, m) {
    const n = cleanName(m.name);
    if (n) c.name = n;
    if (m.look) c.look = sanitizeLook(m.look);
    if (c.room) this.broadcast(c.room, { t: 'room', room: this.snapshot(c.room) });
    c.send({ t: 'welcome', id: c.id, name: c.name, s: this.now(), modes: MODES });
  }

  // ---- rooms ---------------------------------------------------------------------------------
  newCode() {
    for (let k = 0; k < 200; k++) {
      let code = '';
      for (let i = 0; i < 4; i++) code += CODE_CHARS[Math.floor(this.rng() * CODE_CHARS.length)];
      if (!this.rooms.has(code)) return code;
    }
    throw new Error('no free room codes');
  }

  validOpts(o = {}) { return { creatures: o.creatures !== false, public: o.public !== false, weather: cleanWeather(o.weather) }; }

  onCreate(c, m) {
    if (c.room) return this.err(c, 'in_room', 'Leave your current room first');
    const mode = MODES[m.mode] ? m.mode : 'stroke';
    let course;
    try { course = sanitizeCourse(m.course); } catch (e) { return this.err(c, 'bad_course', e.message); }
    const room = {
      code: this.newCode(), mode, course, opts: this.validOpts(m.opts), hostId: c.id, status: 'lobby',
      seed: 0, startedAt: 0, players: [], results: new Map(), board: null, createdAt: this.now(),
    };
    this.rooms.set(room.code, room);
    this.addPlayer(room, c);
    this.log(`room ${room.code} created by ${c.name} (${mode}, ${course.name})`);
    this.broadcast(room, { t: 'room', room: this.snapshot(room) });
  }

  onJoin(c, m) {
    if (c.room) return this.err(c, 'in_room', 'Leave your current room first');
    const room = this.rooms.get(String(m.code || '').toUpperCase().trim());
    if (!room) return this.err(c, 'no_room', 'No room with that code');
    if (room.status !== 'lobby') return this.err(c, 'started', 'That game has already started');
    if (room.players.length >= MODES[room.mode].max) return this.err(c, 'room_full', 'That room is full');
    this.addPlayer(room, c);
    this.broadcast(room, { t: 'room', room: this.snapshot(room) });
  }

  addPlayer(room, c) {
    const used = new Set(room.players.map((p) => p.color));
    const color = PLAYER_COLORS.find((k) => !used.has(k)) || PLAYER_COLORS[room.players.length % PLAYER_COLORS.length];
    room.players.push({ id: c.id, name: c.name, color, left: false, client: c });
    c.room = room;
  }

  onConfig(c, m) {
    const room = c.room;
    if (!room) return this.err(c, 'no_room', 'Not in a room');
    if (room.hostId !== c.id) return this.err(c, 'not_host', 'Only the host can change the game');
    if (room.status !== 'lobby') return this.err(c, 'started', 'The game has started');
    if (m.mode !== undefined) {
      if (!MODES[m.mode]) return this.err(c, 'bad_msg', 'Unknown mode');
      if (room.players.length > MODES[m.mode].max) return this.err(c, 'room_full', `${MODES[m.mode].label} takes at most ${MODES[m.mode].max} players`);
      room.mode = m.mode;
    }
    if (m.course !== undefined) {
      try { room.course = sanitizeCourse(m.course); } catch (e) { return this.err(c, 'bad_course', e.message); }
    }
    if (m.opts !== undefined) room.opts = this.validOpts({ ...room.opts, ...m.opts });
    this.broadcast(room, { t: 'room', room: this.snapshot(room) });
  }

  onStart(c) {
    const room = c.room;
    if (!room) return this.err(c, 'no_room', 'Not in a room');
    if (room.hostId !== c.id) return this.err(c, 'not_host', 'Only the host can start the game');
    if (room.status !== 'lobby') return this.err(c, 'started', 'Already started');
    const need = MODES[room.mode].min;
    if (room.players.length < need) return this.err(c, 'need_players', `${MODES[room.mode].label} needs ${need} player${need > 1 ? 's' : ''}`);
    this.begin(room);
  }

  begin(room) {
    room.status = 'playing';
    room.seed = Math.floor(this.rng() * 1e9);
    room.startedAt = this.now();
    for (const p of room.players) p.name = p.client.name;               // names as they are now (they can change in the lobby)
    room.board = new Scoreboard({
      mode: room.mode, pars: room.course.holes.map((h) => h.par),
      players: room.players.map((p) => ({ id: p.id, name: p.name })),
    });
    this.log(`room ${room.code} started with ${room.players.length} players`);
    this.broadcast(room, { t: 'start', room: this.snapshot(room) });
  }

  onAgain(c) {
    const room = c.room;
    if (!room || room.hostId !== c.id || room.status !== 'finished') return;
    room.players = room.players.filter((p) => !p.left);
    room.status = 'lobby'; room.board = null; room.seed = 0;
    this.broadcast(room, { t: 'room', room: this.snapshot(room) });
  }

  onPose(c, m) {
    const room = c.room;
    if (!room || room.status !== 'playing') return;
    const t = this.now();
    c.bucket = Math.min(POSE_PER_SEC, c.bucket + ((t - c.bucketT) / 1000) * POSE_PER_SEC); c.bucketT = t;
    if (c.bucket < 1) return;                     // a client flooding poses is simply ignored
    c.bucket -= 1;
    const out = { t: 'pose', id: c.id };
    for (const k of POSE_NUM) out[k] = num(m[k]);
    for (const k of POSE_FLAG) out[k] = m[k] ? 1 : 0;
    out.m = m.m === 'swing' || m.m === 'walk' || m.m === 'bash' ? m.m : 'idle';
    out.cl = typeof m.cl === 'string' ? m.cl.slice(0, 3) : 'DR';
    for (const p of room.players) if (p.id !== c.id && !p.left) p.client.send(out);
  }

  onHole(c, m) {
    const room = c.room;
    if (!room || room.status !== 'playing') return;
    if (!room.board.record(c.id, m.h, m.strokes)) return;                  // out of order, repeated or absurd: ignore
    this.broadcast(room, { t: 'hole', id: c.id, h: m.h, strokes: m.strokes }, c);
    this.checkFinished(room);
  }

  leaveRoom(c, why) {
    const room = c.room;
    if (!room) return;
    c.room = null;
    const p = room.players.find((x) => x.id === c.id);
    if (!p) return;
    if (room.status === 'lobby' || room.status === 'finished') room.players = room.players.filter((x) => x !== p);
    else { p.left = true; room.board.leave(c.id); }
    const live = room.players.filter((x) => !x.left);
    if (!live.length) { this.rooms.delete(room.code); this.log(`room ${room.code} closed`); return; }
    if (room.hostId === c.id) room.hostId = live[0].id;                   // the host left: the next player takes over
    this.log(`${c.name} ${why} room ${room.code}`);
    if (room.status === 'playing') {
      this.broadcast(room, { t: 'left', id: c.id, why });
      this.checkFinished(room);
    }
    this.broadcast(room, { t: 'room', room: this.snapshot(room) });
  }

  checkFinished(room) {
    if (room.status !== 'playing' || !room.board.finished()) return;
    room.status = 'finished';
    this.broadcast(room, { t: 'end', room: this.snapshot(room) });
  }

  // ---- views ---------------------------------------------------------------------------------
  broadcast(room, msg, except = null) {
    for (const p of room.players) if (!p.left && p.client !== except) p.client.send(msg);
  }

  snapshot(room) {
    const results = {};
    if (room.board) for (const p of room.players) results[p.id] = room.board.results.get(p.id) || [];
    return {
      code: room.code, mode: room.mode, status: room.status, hostId: room.hostId, seed: room.seed, startedAt: room.startedAt,
      opts: room.opts, course: room.course, max: MODES[room.mode].max, results,
      players: room.players.map((p) => ({ id: p.id, name: p.client?.name ?? p.name, color: p.color, left: p.left, look: p.client?.look ?? defaultLook() })),
    };
  }

  publicRooms() {
    const out = [];
    for (const r of this.rooms.values()) {
      if (r.status !== 'lobby' || !r.opts.public || r.players.length >= MODES[r.mode].max) continue;
      const host = r.players.find((p) => p.id === r.hostId);
      out.push({ code: r.code, mode: r.mode, course: r.course.name, holes: r.course.holes.length, players: r.players.length, max: MODES[r.mode].max, host: host?.name ?? '' });
    }
    return out;
  }
}
