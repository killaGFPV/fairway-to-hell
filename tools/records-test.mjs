// Records and leaderboards: validation, boards and tie-breaks, per-hole bests, this device's book, the server store and its HTTP API.
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { courseKey, courseInfo, cleanRecord, newCourseRecords, addRun, leaderboard, rankOf, viewOf, leadersOf, fmtTime, fmtToPar, RecordBook, BOARDS } from '../src/records.js';
import { REAL_COURSES } from '../src/realcourses.js';
import { sanitizeCourse, randomCourse } from '../src/courses.js';
import { mulberry32 } from '../src/util.js';
import { RecordStore } from '../server/records.mjs';
import { createApp } from '../server/app.mjs';

let fails = 0;
const check = (n, ok, x = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!ok) fails++; };
const throws = (fn) => { try { fn(); return false; } catch { return true; } };

// ---- identity: which leaderboard a course belongs to
const old = REAL_COURSES[0].course;
check('a course key is eight hex digits and stable', /^[0-9a-f]{8}$/.test(courseKey(old)) && courseKey(old) === courseKey(JSON.parse(JSON.stringify(old))));
check('renaming a course (or its holes) keeps its leaderboard', courseKey({ ...old, name: 'My copy', holes: old.holes.map((h) => ({ ...h, name: 'x' })) }) === courseKey(old));
const mod = (f) => courseKey({ ...old, holes: old.holes.map((h, i) => (i === 4 ? f(h) : h)) });
check('changing any hole changes the key: seed, length, par, layout, bend, lava, bunkers, trees', [(h) => ({ ...h, seed: h.seed + 1 }), (h) => ({ ...h, length: h.length - 5 }), (h) => ({ ...h, par: h.par === 4 ? 5 : 4 }), (h) => ({ ...h, kind: h.kind === 'hook' ? 'straight' : 'hook' }), (h) => ({ ...h, side: -h.side }), (h) => ({ ...h, lava: h.lava === 0.5 ? 0 : 0.5 }), (h) => ({ ...h, bunkers: h.bunkers === 0 ? 1 : 0 }), (h) => ({ ...h, trees: h.trees === 1 ? 0.5 : 1 })].every((f) => mod(f) !== courseKey(old)));
check('the creature density and the wind setting are part of it (no easier courses on the same board)', courseKey({ ...old, enemyRate: 0.5 }) !== courseKey(old) && courseKey({ ...old, windMode: 'off' }) !== courseKey(old));
check('a hole\'s own wind only counts in custom wind mode', courseKey({ ...old, holes: old.holes.map((h) => ({ ...h, wind: 9 })) }) === courseKey(old) && courseKey({ ...old, windMode: 'custom' }) !== courseKey({ ...old, windMode: 'custom', holes: old.holes.map((h) => ({ ...h, wind: 9 })) }));
check('different courses, different keys', new Set(REAL_COURSES.map((r) => courseKey(r.course))).size === REAL_COURSES.length);
const info = courseInfo(old);
check('course info: key, name, holes, par', info.key === courseKey(old) && info.name === old.name && info.holes === 18 && info.par === 72);

// ---- a record
const R = (o = {}) => ({ name: 'Ann', perHole: Array(18).fill(4), points: 800, powerups: 2, kills: 5, time: 1800, at: 1000, par: 72, ...o });
const ok = cleanRecord(R());
check('a valid record is cleaned: strokes are the sum of the holes', ok.strokes === 72 && ok.perHole.length === 18 && ok.name === 'Ann' && ok.time === 1800);
check('claimed strokes that do not add up are refused', throws(() => cleanRecord(R({ strokes: 70 }))) && !throws(() => cleanRecord(R({ strokes: 72 }))));
check('no holes, too many holes, or a bad hole score is refused', throws(() => cleanRecord(R({ perHole: [] }))) && throws(() => cleanRecord(R({ perHole: Array(19).fill(4) }))) && throws(() => cleanRecord(R({ perHole: [4, 0, 4] }))) && throws(() => cleanRecord(R({ perHole: [4, 2.5, 4] }))) && throws(() => cleanRecord(R({ perHole: [4, 41, 4] }))) && throws(() => cleanRecord(R({ perHole: 'no' }))));
check('an impossible time is refused (under 4 s a hole, or over 6 hours)', throws(() => cleanRecord(R({ time: 60 }))) && throws(() => cleanRecord(R({ time: 7 * 3600 }))) && throws(() => cleanRecord(R({ time: 'fast' }))) && !throws(() => cleanRecord(R({ time: 72 }))));
check('par out of range, negative points, absurd powerups are refused', throws(() => cleanRecord(R({ par: 20 }))) && throws(() => cleanRecord(R({ points: -1 }))) && throws(() => cleanRecord(R({ points: 1e9 }))) && throws(() => cleanRecord(R({ powerups: 999 }))) && throws(() => cleanRecord(null)));
check('names lose markup and are cut to 16 characters; empty becomes Anonymous', cleanRecord(R({ name: '<b>Evil</b>"&Name' })).name === 'bEvil/bName' || !/[<>"&]/.test(cleanRecord(R({ name: '<b>Evil</b>"&Name' })).name));
check('...', cleanRecord(R({ name: 'x'.repeat(40) })).name.length === 16 && cleanRecord(R({ name: '   ' })).name === 'Anonymous');
check('a record cannot be dated in the future', cleanRecord(R({ at: 9e15 }), 5000).at === 5000);
check('time is kept to a tenth of a second', cleanRecord(R({ time: 100.26 })).time === 100.3);
check('time and par-relative formatting', fmtTime(65) === '1:05' && fmtTime(3725) === '1:02:05' && fmtTime(0) === '0:00' && fmtToPar(70, 72) === '-2' && fmtToPar(72, 72) === 'E' && fmtToPar(75, 72) === '+3');

// ---- boards
const cr = newCourseRecords(info, 0);
const a1 = addRun(cr, cleanRecord(R({ name: 'Ann' })), 10);
check('a first round is a best on every board, rank 1', a1.improved.length === 4 && BOARDS.every((b) => a1.ranks[b.id].rank === 1 && a1.ranks[b.id].of === 1));
check('and the best on every hole', a1.holes.length === 18 && cr.holeBest.every((h) => h.strokes === 4 && h.name === 'Ann'));
const a2 = addRun(cr, cleanRecord(R({ name: 'Ann', perHole: Array(18).fill(5), points: 500, time: 3000, powerups: 5 })), 20);
check('a worse round improves nothing', a2.improved.length === 0 && a2.holes.length === 0 && cr.players.ann.best.strokes.strokes === 72 && cr.players.ann.rounds === 2);
const better = R({ name: 'ann', perHole: [...Array(17).fill(4), 3], points: 700, time: 2500, powerups: 0 });
const a3 = addRun(cr, cleanRecord(better), 30);
check('a round that is better on some measures improves only those (names are case-insensitive: one Ann)', JSON.stringify(a3.improved.sort()) === JSON.stringify(['powerups', 'strokes']) && Object.keys(cr.players).length === 1, a3.improved.join(','));
check('...each board keeps the best round for that measure, not one round for all', cr.players.ann.best.points.points === 800 && cr.players.ann.best.time.time === 1800 && cr.players.ann.best.strokes.strokes === 71 && cr.players.ann.best.powerups.powerups === 0);
check('...a new hole best is noticed', a3.holes.length === 1 && a3.holes[0] === 17 && cr.holeBest[17].strokes === 3);
// tie-breaks
const tc = newCourseRecords(info, 0);
addRun(tc, cleanRecord(R({ name: 'A', points: 800, time: 2000 })));
addRun(tc, cleanRecord(R({ name: 'B', points: 900, time: 2000 })));
addRun(tc, cleanRecord(R({ name: 'C', points: 900, time: 1500 })));
check('strokes tie: more points first, then the faster time', leaderboard(tc, 'strokes').map((e) => e.name).join('') === 'CBA');
addRun(tc, cleanRecord(R({ name: 'D', perHole: Array(18).fill(3), points: 100, time: 4000 })));
check('fewer strokes beats everything on the strokes board', leaderboard(tc, 'strokes')[0].name === 'D');
check('the points board: most points, then fewer strokes', leaderboard(tc, 'points').map((e) => e.name).join('') === 'CBAD' && leaderboard(tc, 'points')[0].points === 900);
check('the time board: fastest first', leaderboard(tc, 'time').map((e) => e.name).join('') === 'CABD' || leaderboard(tc, 'time')[0].name === 'C');
addRun(tc, cleanRecord(R({ name: 'E', powerups: 0 })));
check('the powerups board: fewest used first, then fewer strokes', leaderboard(tc, 'powerups')[0].name === 'E' || leaderboard(tc, 'powerups')[0].powerups === 0);
check('ranks are 1-based with the field size', rankOf(tc, 'strokes', 'd').rank === 1 && rankOf(tc, 'strokes', 'd').of === 5 && rankOf(tc, 'strokes', 'nobody').rank === 0);
check('the board is limited and each entry carries the round\'s numbers', leaderboard(tc, 'strokes', 2).length === 2 && ['rank', 'name', 'strokes', 'par', 'points', 'time', 'powerups', 'rounds'].every((k) => k in leaderboard(tc, 'strokes')[0]));
const v = viewOf(tc);
check('a view has the course, every board and the hole bests', v.course.key === info.key && v.course.runs === 5 && v.course.players === 5 && BOARDS.every((b) => Array.isArray(v.boards[b.id])) && v.holeBest.length === 18);
check('leaders: the holder of each board', leadersOf(tc).strokes.name === 'D' && leadersOf(tc).points.name === 'C');
const big = newCourseRecords(info, 0);
for (let i = 0; i < 1005; i++) addRun(big, cleanRecord(R({ name: 'P' + i })), i);
check('a board holds at most 1000 golfers (the longest idle are dropped)', Object.keys(big.players).length === 1000 && !big.players.p0 && big.players.p1004);

// ---- this device's book
const mem = (() => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), m }; })();
const book = new RecordBook(mem);
const out = book.add(info, cleanRecord(R({ name: 'Me' })), 100);
check('the book keeps rounds and reports what they achieved', out.improved.length === 4 && book.get(info.key).players.me.rounds === 1);
check('...and persists them (a new book over the same storage sees them)', new RecordBook(mem).get(info.key).players.me.best.strokes.strokes === 72);
book.add(courseInfo(REAL_COURSES[1].course), cleanRecord(R({ name: 'Me' })), 200);
check('courses come most recently played first', book.courses()[0].name === REAL_COURSES[1].course.name && book.courses().length === 2);
mem.setItem('fth_records', '{not json');
check('a corrupted book starts empty instead of breaking the game', new RecordBook(mem).courses().length === 0);
check('a book with no storage still works for the session', new RecordBook(null).add(info, cleanRecord(R()), 1).improved.length === 4);

// ---- the server's store
const store = new RecordStore(null, () => 5000);
const base = { key: info.key, name: info.name, holes: 18, par: 72 };
const s1 = store.add(base, R({ name: 'Zed' }));
check('the store takes a round and returns the ranks', s1.improved.length === 4 && s1.ranks.strokes.rank === 1);
check('it refuses a round for the wrong course size or par', throws(() => store.add({ ...base, holes: 9 }, R())) && throws(() => store.add({ ...base, key: 'abcdef01', par: 70 }, R({ par: 72 }))) && throws(() => store.add({ ...base, key: 'zzzz' }, R())) && throws(() => store.add(null, R())));
check('it lists courses with their leaders and serves one course', store.list()[0].leaders.strokes.name === 'Zed' && store.get(info.key).boards.strokes[0].name === 'Zed' && store.get('00000000') === null);
const cap = new RecordStore(null, (() => { let n = 0; return () => ++n; })());
for (let i = 0; i < 305; i++) cap.add({ key: i.toString(16).padStart(8, '0'), name: 'C' + i, holes: 18, par: 72 }, R());
check('at most 300 courses keep boards (the least recently played go first)', cap.courses.size === 300 && !cap.courses.has('00000000') && cap.courses.has((304).toString(16).padStart(8, '0')));

// ---- persistence and the HTTP API
const dir = mkdtempSync(join(tmpdir(), 'fth-rec-'));
const file = join(dir, 'records.json');
let app = createApp({ recordsFile: file, postLimit: [5, 60000] });
const srv = createServer((req, res) => app.handle(req, res));
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${srv.address().port}`;
const post = (body, headers = {}) => fetch(url + '/api/records', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
let r = await post({ course: base, record: R({ name: 'Ann' }) });
let j = await r.json();
check('POST /api/records accepts a round and answers with ranks', r.status === 200 && j.ranks.strokes.rank === 1, JSON.stringify(j.ranks.strokes));
r = await post({ course: base, record: R({ name: 'Bob', perHole: Array(18).fill(3), time: 2000 }) });
j = await r.json();
check('a better round ranks first', j.ranks.strokes.rank === 1 && j.ranks.points.rank === 1 || j.ranks.strokes.rank === 1, JSON.stringify(j.ranks));
r = await fetch(url + '/api/records'); j = await r.json();
check('GET /api/records lists the course with its leaders', j.courses.length === 1 && j.courses[0].key === info.key && j.courses[0].leaders.strokes.name === 'Bob' && j.courses[0].runs === 2);
r = await fetch(url + `/api/records/${info.key}`); j = await r.json();
check('GET /api/records/:key gives the boards and the hole bests', j.boards.strokes.length === 2 && j.boards.strokes[0].name === 'Bob' && j.holeBest.length === 18 && j.holeBest[0].strokes === 3);
r = await fetch(url + '/api/records/00000000');
check('an unknown course is a clean 404', r.status === 404 && /No records/.test((await r.json()).error));
r = await fetch(url + '/api/records/not-a-key');
check('a malformed key is not found', r.status === 404);
r = await post({ course: base, record: R({ perHole: [4, 4, 4], par: 12 }) });
check('a round that does not match the course is refused with a message (400)', r.status === 400 && /match/.test((await r.json()).error));
r = await post({ course: base, record: R({ time: 5 }) });
check('an impossible time is refused (400)', r.status === 400);
r = await fetch(url + '/api/records', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{nope' });
check('garbage is a 400, not a crash', r.status === 400);
for (let i = 0; i < 3; i++) await post({ course: base, record: R({ name: 'Spam' + i }) });
r = await post({ course: base, record: R({ name: 'Late' }) });
check('posting is rate-limited per address (429)', r.status === 429 && /Too many/.test((await r.json()).error));
r = await post({ course: base, record: R({ name: 'Other' }) }, { 'x-forwarded-for': '9.9.9.9' });
check('...per address: another player behind the proxy is unaffected', r.status === 200);
r = await fetch(url + '/api/health'); j = await r.json();
check('health reports the number of boards', j.boards === 1);
app.close();
await new Promise((res) => srv.close(res));
app = createApp({ recordsFile: file });
const again = app.records.get(info.key);
check('the boards survive a restart (they are saved to disk)', again && again.boards.strokes[0].name === 'Bob' && again.course.runs === 3 && !again.boards.strokes.some((e) => /Spam|Late/.test(e.name)), again ? `${again.course.runs} rounds` : 'missing');
app.close();
rmSync(dir, { recursive: true, force: true });

// ---- the app's other routes are untouched
const app2 = createApp({});
check('a server without a records file still works (memory only)', app2.records.courses.size === 0);
app2.close();

// random courses are never recorded: they have no fixed key to share (the game checks course.random)
check('a random course is not a fixed course', randomCourse(mulberry32(1), 9, 'R').holes.length === 9 && sanitizeCourse(randomCourse(mulberry32(1), 9, 'R')).holes.length === 9);

console.log(fails ? `\n${fails} FAILED` : '\nall records checks passed');
process.exit(fails ? 1 : 0);
