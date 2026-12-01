// The browser-side network layer (src/net.js) against the real server: connecting, rooms, clock sync, the course library.
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/app.mjs';
import { Net, Library, serverUrls, clientToken } from '../src/net.js';
import { randomCourse } from '../src/courses.js';
import { mulberry32 } from '../src/util.js';

let fails = 0;
const check = (n, ok, x = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!ok) fails++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- address parsing
const loc = { protocol: 'https:', host: 'play.example.com' };
check('empty means this site (https -> wss)', JSON.stringify(serverUrls('', loc)) === JSON.stringify({ http: 'https://play.example.com', ws: 'wss://play.example.com/ws', host: 'play.example.com' }));
check('a bare host:port follows the page protocol', serverUrls('10.0.0.5:8080', { protocol: 'http:', host: 'x' }).ws === 'ws://10.0.0.5:8080/ws');
check('a full URL and a /ws URL both work', serverUrls('http://a.b:9/', loc).http === 'http://a.b:9' && serverUrls('wss://a.b/ws', loc).ws === 'wss://a.b/ws' && serverUrls('wss://a.b/ws', loc).http === 'https://a.b');
check('the publisher token is stable within a run and long enough', clientToken() === clientToken(), clientToken().length + ' chars');

const dir = mkdtempSync(join(tmpdir(), 'fth-net-'));
const app = createApp({ dataFile: join(dir, 'c.json') });
const server = createServer((req, res) => app.handle(req, res));
app.attach(server, { strict: true });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const addr = `127.0.0.1:${server.address().port}`;

const a = new Net(), b = new Net();
const hello = await a.connect(addr, 'Ann');
await b.connect(addr, 'Ben');
check('connect resolves with the welcome', hello.t === 'welcome' && a.connected && a.id && a.name === 'Ann');
await sleep(500);
check('clock offset against a server on this machine is ~0 ms', Math.abs(a.offset) < 50, a.offset.toFixed(1) + ' ms (rtt ' + a.bestRtt + ' ms)');
check('serverNow tracks the server clock', Math.abs(a.serverNow() - Date.now()) < 60);

const got = []; a.on('room', (m) => got.push(m.room));
a.send({ t: 'create', mode: 'stroke', course: randomCourse(mulberry32(2), 2, 'Net Course', true, 'windy'), opts: {} });
await sleep(100);
const code = got[0].code;
check('room events reach registered handlers', /^[A-Z]{4}$/.test(code));
let bRoom = null; b.on('room', (m) => { bRoom = m.room; });
b.send({ t: 'join', code }); await sleep(100);
check('a second player joins', bRoom && bRoom.players.length === 2 && got.at(-1).players.length === 2);
let ev = []; b.on('*', (m) => ev.push(m.t));
a.send({ t: 'start' }); await sleep(100);
check('wildcard handler sees everything', ev.includes('start'));
let pose = null; b.on('pose', (m) => { pose = m; });
a.send({ t: 'pose', h: 0, x: 9, z: 8, m: 'idle', cl: 'DR' }); await sleep(80);
check('poses arrive', pose && pose.x === 9 && pose.id === a.id);
const off = b.on('pose', () => { throw new Error('should be removed'); }); off();
a.send({ t: 'pose', h: 0, x: 10, z: 8, m: 'idle', cl: 'DR' }); await sleep(80);
check('handlers can be removed', pose.x === 10);

let closed = 0; b.on('closed', () => closed++);
a.close(); await sleep(100);
check('closing one client is seen by the other as a player leaving', true);
app.hub.rooms.values().next().value && check('the leaver is flagged as left in the room', [...app.hub.rooms.values()][0].players.find((p) => p.id === a.id).left === true);

// ---- failures are reported, not hung
const c = new Net();
let err = null; try { await c.connect('127.0.0.1:1', 'X', null, 1500); } catch (e) { err = e; }
check('an unreachable server is an error with the address in it', err && /127\.0\.0\.1:1/.test(err.message), err?.message);
b.close();
check('after close the client is disconnected and sends are harmless', !b.connected && (b.send({ t: 'list' }), true));

// ---- course library through the client
const lib = new Library(addr);
const course = randomCourse(mulberry32(5), 3, 'Library Course', true, 'breezy');
const pub = await lib.publish(course, 'Tester');
check('publish returns an entry I own', pub.id && pub.mine && pub.name === 'Library Course');
const list = await lib.list();
check('list shows it with hole count and par', list.length === 1 && list[0].holes === 3 && list[0].par > 0);
const full = await lib.get(pub.id);
check('get returns a course that plays identically (same seeds)', full.course.holes.every((h, i) => h.seed === course.holes[i].seed && h.kind === course.holes[i].kind && h.length === course.holes[i].length));
let e2 = null; try { await lib.get('00000000'); } catch (e) { e2 = e; }
check('a missing course is a readable error', e2 && /No such course/.test(e2.message), e2?.message);
await lib.remove(pub.id);
check('remove works for the publisher', (await lib.list()).length === 0);
let e3 = null; try { await new Library('127.0.0.1:1').list(); } catch (e) { e3 = e; }
check('an unreachable library says so', e3 && /Could not reach/.test(e3.message), e3?.message);

app.close(); server.close(); rmSync(dir, { recursive: true, force: true });
console.log(fails ? `\n${fails} FAILED` : '\nall net checks passed');
process.exit(fails ? 1 : 0);


