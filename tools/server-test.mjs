// Multiplayer server: the room hub (fake clients), the course library (real HTTP) and the WebSocket relay (real sockets).
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hub } from '../server/hub.mjs';
import { CourseStore } from '../server/store.mjs';
import { createApp } from '../server/app.mjs';
import { randomCourse } from '../src/courses.js';
import { mulberry32 } from '../src/util.js';

let fails = 0;
const check = (n, ok, x = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!ok) fails++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const course = (n = 3, name = 'Test Course') => randomCourse(mulberry32(7), n, name, true, 'breezy');

// ================= hub with fake clients =================
function fake(hub, name) {
  const c = hub.connect({ inbox: [], send(o) { this.inbox.push(o); } });
  hub.handle(c, { t: 'hello', name });
  c.last = (t) => [...c.inbox].reverse().find((m) => m.t === t);
  c.all = (t) => c.inbox.filter((m) => m.t === t);
  return c;
}
{
  let clock = 1000;
  const hub = new Hub({ now: () => clock, rng: mulberry32(1) });
  const a = fake(hub, 'Alice'), b = fake(hub, 'Bob'), c = fake(hub, 'Cy');
  check('hello answers with an id, the clean name and the server clock', a.last('welcome').id === a.id && a.last('welcome').name === 'Alice' && a.last('welcome').s === 1000);
  hub.handle(a, { t: 'hello', name: '  <b>Evil</b>"\n' });
  check('names are stripped of markup and control characters', a.name === 'bEvil/b' || !/[<>"\n]/.test(a.name), a.name);
  hub.handle(a, { t: 'hello', name: 'Alice', look: { o: 3, s: 2, h: 99, c: 5 } });
  hub.handle(b, { t: 'hello', name: 'Bob', look: 'junk' });

  hub.handle(a, { t: 'create', mode: 'match', course: course(3), opts: {} });
  const code = a.last('room').room.code;
  check('creating a room returns a 4-letter code with the host as the only player', /^[A-Z]{4}$/.test(code) && a.last('room').room.players.length === 1 && a.last('room').room.hostId === a.id);
  check('the course was validated and stored', a.last('room').room.course.holes.length === 3);
  hub.handle(b, { t: 'join', code: code.toLowerCase() });
  check('joining works with any letter case and both players see the update', b.last('room').room.players.length === 2 && a.last('room').room.players.length === 2);
  const pl = a.last('room').room.players;
  check('each player look travels with the room (junk is replaced by the default, out-of-range parts too)', JSON.stringify(pl[0].look) === JSON.stringify({ o: 3, s: 2, h: 0, c: 5 }) && JSON.stringify(pl[1].look) === JSON.stringify({ o: 0, s: 0, h: 0, c: 0 }), JSON.stringify(pl.map((p) => p.look)));
  check('players get distinct colours', new Set(a.last('room').room.players.map((p) => p.color)).size === 2);
  hub.handle(c, { t: 'join', code });
  check('match play takes exactly two players', c.last('error')?.code === 'room_full');
  hub.handle(c, { t: 'join', code: 'ZZZZ' });
  check('unknown code is reported', c.last('error')?.code === 'no_room');
  hub.handle(b, { t: 'start' });
  check('only the host can start', b.last('error')?.code === 'not_host');
  hub.handle(b, { t: 'config', mode: 'stroke' });
  check('only the host can configure', b.all('error').length === 2 && b.last('error').code === 'not_host');
  check('the room is listed publicly until it fills up', hub.publicRooms().length === 0, '(full match room: not listed)');

  clock = 5000;
  hub.handle(a, { t: 'start' });
  const st = a.last('start').room;
  check('start sends everyone the course, a shared seed and the start time', st.status === 'playing' && st.seed > 0 && st.startedAt === 5000 && b.last('start').room.seed === st.seed);
  hub.handle(c, { t: 'join', code });
  check('a started game cannot be joined', c.last('error')?.code === 'started');

  // pose relay
  hub.handle(a, { t: 'pose', h: 0, x: 1.5, z: 2.5, yw: 0.3, m: 'swing', b: 0.4, th: 0, ws: 0, cl: 'DR', bx: 1, by: 2, bz: 3, bs: 1, cel: 0, dead: 0, st: 1, evil: 'x', x2: 5 });
  const pose = b.last('pose');
  check('poses reach the rival with an id, and only whitelisted fields', pose && pose.id === a.id && pose.x === 1.5 && pose.m === 'swing' && pose.evil === undefined && pose.x2 === undefined);
  check('...but never echo back to the sender', a.all('pose').length === 0);
  hub.handle(a, { t: 'pose', h: 0, x: 'NaN', z: Infinity, m: '<script>', cl: 'DRIVERXXXX' });
  const p2 = b.last('pose');
  check('garbage poses are sanitised (finite numbers, known modes, 3-char clubs)', Number.isFinite(p2.x) && Number.isFinite(p2.z) && p2.m === 'idle' && p2.cl.length <= 3);
  const before = b.all('pose').length;
  for (let i = 0; i < 200; i++) hub.handle(a, { t: 'pose', h: 0, x: i, z: 0, m: 'idle' });
  check('a flood of poses is rate limited', b.all('pose').length - before <= 45, `${b.all('pose').length - before} of 200 forwarded`);

  // scoring
  hub.handle(a, { t: 'hole', h: 1, strokes: 4 });
  check('holes must be reported in order', b.all('hole').length === 0);
  hub.handle(a, { t: 'hole', h: 0, strokes: 4 });
  check('a finished hole is relayed to the rival', b.last('hole')?.id === a.id && b.last('hole').strokes === 4);
  hub.handle(b, { t: 'hole', h: 0, strokes: 5 });
  check('...and the official card keeps it', hub.rooms.get(code).board.matchState().lead === 1);
  hub.handle(a, { t: 'hole', h: 1, strokes: 3 }); hub.handle(b, { t: 'hole', h: 1, strokes: 3 });   // halved: a stays 1 up
  hub.handle(a, { t: 'hole', h: 2, strokes: 3 });          // last hole: b has not finished it yet
  check('a match that can still be caught is not over', a.all('end').length === 0);
  hub.handle(b, { t: 'hole', h: 2, strokes: 6 });
  check('the match ends when decided and both players are told', a.last('end') && b.last('end') && a.last('end').room.status === 'finished');
  check('the snapshot carries every score so a client can rebuild the card', JSON.stringify(a.last('end').room.results[a.id]) === '[4,3,3]');
  hub.handle(a, { t: 'again' });
  check('the host can send everyone back to the lobby for a rematch', a.last('room').room.status === 'lobby' && a.last('room').room.players.length === 2);
  hub.handle(a, { t: 'leave' });
  check('when the host leaves, the next player becomes host', b.last('room').room.hostId === b.id && b.last('room').room.players.length === 1);
  hub.handle(b, { t: 'leave' });
  check('an empty room is deleted', hub.rooms.size === 0);
}
{
  // stroke play, three players, someone drops
  const hub = new Hub({ now: () => 0, rng: mulberry32(9) });
  const a = fake(hub, 'A'), b = fake(hub, 'B'), c = fake(hub, 'C');
  hub.handle(a, { t: 'create', mode: 'stroke', course: course(2), opts: { public: true } });
  const code = a.last('room').room.code;
  check('stroke rooms are listed for browsing', hub.publicRooms()[0]?.code === code && hub.publicRooms()[0].host === 'A');
  hub.handle(b, { t: 'join', code }); hub.handle(c, { t: 'join', code });
  hub.handle(a, { t: 'config', mode: 'match' });
  check('cannot switch to match play with three players', a.last('error')?.code === 'room_full');
  hub.handle(a, { t: 'config', opts: { creatures: false } });
  check('host options reach everyone', c.last('room').room.opts.creatures === false);
  hub.handle(a, { t: 'start' });
  hub.handle(a, { t: 'hole', h: 0, strokes: 4 }); hub.handle(a, { t: 'hole', h: 1, strokes: 4 });
  hub.handle(b, { t: 'hole', h: 0, strokes: 5 });
  hub.disconnect(c);
  check('a disconnect is announced', a.last('left')?.id === c.id && b.last('left')?.id === c.id);
  check('the game continues for the rest', !a.last('end'));
  hub.handle(b, { t: 'hole', h: 1, strokes: 5 });
  check('...and ends when the last active player finishes', a.last('end') && b.last('end') && a.last('end').room.status === 'finished');
  check('the player who dropped is on the card as having left', a.last('end').room.players.find((p) => p.id === c.id).left === true);
  hub.disconnect(a); hub.disconnect(b);
  check('hub cleans up', hub.rooms.size === 0 && hub.clients.size === 0);
}
{
  const hub = new Hub({ rng: mulberry32(3) });
  const a = fake(hub, 'A');
  hub.handle(a, { t: 'create', mode: 'stroke', course: { holes: [] }, opts: {} });
  check('an invalid course is refused', a.last('error')?.code === 'bad_course');
  hub.handle(a, { t: 'nonsense' }); hub.handle(a, null); hub.handle(a, { t: 'join' });
  check('unknown or malformed messages produce errors, not crashes', a.all('error').length >= 3);
  hub.handle(a, { t: 'create', mode: 'stroke', course: course(1), opts: {} });
  hub.handle(a, { t: 'create', mode: 'stroke', course: course(1), opts: {} });
  check('cannot create a second room while in one', a.last('error')?.code === 'in_room');
}

// ================= course library =================
const dir = mkdtempSync(join(tmpdir(), 'fth-'));
const file = join(dir, 'courses.json');
{
  const store = new CourseStore(file, () => 1234);
  const s = store.put(course(3, 'My Course'), 'Zed <b>', 'tokentokentoken');
  check('publishing returns a short id and marks the publisher', /^[0-9a-f]{8}$/.test(s.id) && s.mine === true && s.holes === 3 && s.name === 'My Course');
  check('author is cleaned', !/[<>]/.test(store.list()[0].author));
  check('the same course gives the same id (no duplicates)', store.put(course(3, 'My Course'), 'Other', 'differenttoken1').id === s.id && store.list().length === 1);
  check('listing hides who owns what unless you hold the token', store.list()[0].mine === false && store.list('tokentokentoken')[0].mine === true);
  check('only the publisher can delete', store.remove(s.id, 'differenttoken1') === 'forbidden' && store.remove('nope', 'x') === 'missing');
  store.flush();
  check('the library is written to disk', existsSync(file));
  const again = new CourseStore(file);
  check('...and read back after a restart', again.list().length === 1 && again.get(s.id).course.holes.length === 3);
  check('deleting works for the owner', again.remove(s.id, 'tokentokentoken') === 'ok' && again.list().length === 0);
  let threw = false; try { again.put({ holes: [] }, 'x', 'tokentokentoken'); } catch { threw = true; }
  check('invalid courses are refused', threw);
  threw = false; try { again.put(course(2), 'x', ''); } catch { threw = true; }
  check('a missing token is refused', threw);
}

// ================= real server: HTTP + WebSocket =================
const app = createApp({ dataFile: join(dir, 'api.json') });
const server = createServer((req, res) => app.handle(req, res));
app.attach(server, { strict: true });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port, base = `http://127.0.0.1:${port}`;
const J = (path, o = {}, token = 'apitokenapitoken') => fetch(base + path, { ...o, headers: { 'content-type': 'application/json', 'x-fth-token': token, ...(o.headers || {}) } }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
{
  const h = await J('/api/health');
  check('health endpoint', h.status === 200 && h.body.ok === true);
  const c1 = course(4, 'Over HTTP');
  const p = await J('/api/courses', { method: 'POST', body: JSON.stringify({ course: c1, author: 'Tester' }) });
  check('POST /api/courses publishes', p.status === 200 && p.body.id && p.body.mine === true, JSON.stringify(p.body));
  const l = await J('/api/courses');
  check('GET /api/courses lists it', l.body.courses.length === 1 && l.body.courses[0].name === 'Over HTTP' && l.body.courses[0].holes === 4);
  const g = await J('/api/courses/' + p.body.id);
  check('GET /api/courses/:id returns the whole course for playing', g.status === 200 && g.body.course.holes.length === 4 && g.body.course.holes[0].seed === c1.holes[0].seed);
  const bad = await J('/api/courses', { method: 'POST', body: JSON.stringify({ course: { holes: [] } }) });
  check('an invalid course is a 400', bad.status === 400);
  const nope = await J('/api/courses/deadbeef');
  check('an unknown id is a 404', nope.status === 404);
  const forb = await J('/api/courses/' + p.body.id, { method: 'DELETE' }, 'someoneelsesomeone');
  check("someone else cannot delete it (403)", forb.status === 403);
  const big = await fetch(base + '/api/courses', { method: 'POST', body: 'x'.repeat(200000), headers: { 'x-fth-token': 'apitokenapitoken' } }).then((r) => r.status).catch(() => 'closed');
  check('an oversized request is refused', big === 400 || big === 'closed' || big === 413, String(big));
  const pre = await fetch(base + '/api/courses', { method: 'OPTIONS' });
  check('CORS preflight allows other origins to use the library', pre.status === 204 && pre.headers.get('access-control-allow-origin') === '*');
  const d = await J('/api/courses/' + p.body.id, { method: 'DELETE' });
  check('the owner can delete it', d.status === 200 && (await J('/api/courses')).body.courses.length === 0);
}
{
  // two real WebSocket players play a short match
  const open = (name) => new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const inbox = [];
    ws.onmessage = (e) => inbox.push(JSON.parse(e.data));
    ws.onopen = () => { ws.send(JSON.stringify({ t: 'hello', name })); resolve({ ws, inbox, send: (o) => ws.send(JSON.stringify(o)), last: (t) => [...inbox].reverse().find((m) => m.t === t), close: () => ws.close() }); };
    ws.onerror = () => reject(new Error('ws error'));
  });
  const a = await open('Ann'), b = await open('Ben');
  await sleep(50);
  check('socket handshake gives an id and the server clock', a.last('welcome')?.id && Math.abs(a.last('welcome').s - Date.now()) < 5000);
  a.send({ t: 'ping', c: 7 }); await sleep(30);
  check('ping/pong for clock sync', a.last('pong')?.c === 7 && typeof a.last('pong').s === 'number');
  a.send({ t: 'create', mode: 'match', course: course(2, 'Socket Course'), opts: {} }); await sleep(50);
  const code = a.last('room').room.code;
  b.send({ t: 'list' }); await sleep(30);
  check('open rooms can be browsed', b.last('rooms').rooms.some((r) => r.code === code && r.course === 'Socket Course'));
  b.send({ t: 'join', code }); await sleep(50);
  a.send({ t: 'start' }); await sleep(50);
  check('both sockets get the start with the same seed', a.last('start').room.seed === b.last('start').room.seed && b.last('start').room.players.length === 2);
  a.send({ t: 'pose', h: 0, x: 3, z: 4, yw: 1, m: 'walk', ws: 14, cl: 'DR', bx: 3, by: 0, bz: 4, bs: 0, cel: 0, dead: 0, bh: 1, st: 0 }); await sleep(50);
  check('poses travel across real sockets', b.last('pose')?.x === 3 && b.last('pose').m === 'walk' && b.last('pose').ws === 14);
  a.send({ t: 'hole', h: 0, strokes: 3 }); b.send({ t: 'hole', h: 0, strokes: 4 });
  a.send({ t: 'hole', h: 1, strokes: 3 }); b.send({ t: 'hole', h: 1, strokes: 3 }); await sleep(80);
  check('the finished game is announced to both', a.last('end')?.room.status === 'finished' && b.last('end')?.room.results[a.last('welcome').id].join() === '3,3');
  b.close(); await sleep(60);
  check('a closed socket removes the player', app.hub.clients.size === 1);
  a.close(); await sleep(60);
  check('and the room goes away when everyone has left', app.hub.rooms.size === 0 && app.hub.clients.size === 0);
  // junk on the wire must not take the server down
  const j = await new Promise((r) => { const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`); ws.onopen = () => { ws.send('not json'); ws.send('{"t":5}'); ws.send(JSON.stringify({ t: 'create', course: 1 })); setTimeout(() => { r(ws.readyState === 1); ws.close(); }, 80); }; ws.onerror = () => r(false); });
  check('malformed frames do not crash or disconnect the server', j);
  const other = await new Promise((r) => { const ws = new WebSocket(`ws://127.0.0.1:${port}/not-ws`); ws.onerror = () => r('refused'); ws.onopen = () => { r('opened'); ws.close(); }; setTimeout(() => r('hang'), 1500); });
  check('only /ws accepts sockets', other !== 'opened', other);
}
app.close(); server.close(); rmSync(dir, { recursive: true, force: true });
console.log(fails ? `\n${fails} FAILED` : '\nall server checks passed');
process.exit(fails ? 1 : 0);



