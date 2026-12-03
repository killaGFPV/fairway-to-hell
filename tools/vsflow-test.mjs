// The real multiplayer flow methods from src/main.js (hole results, match/stroke screens, scoreboard, pose broadcast, rival window)
// run against stubs, with the real Scoreboard, RemotePlayer and server hub rules.
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { Scoreboard, MODES, fmtToPar } from '../src/versus.js';
import { cleanWeather } from '../src/weather.js';
import { RemotePlayer, PIP_VIEWS } from '../src/remote.js';
import { Golfer } from '../src/golfer.js';
import { setVoxelDetail, makeVoxelMaterial } from '../src/voxel.js';
import { CLUBS } from '../src/physics.js';
import { sanitizeCourse, randomCourse } from '../src/courses.js';
import { mulberry32 } from '../src/util.js';
import { loadTestAssets } from './_assets.mjs';

globalThis.document = { createElement: () => ({ getContext: () => new Proxy({}, { get: (_, k) => (k === 'measureText' ? () => ({ width: 80 }) : () => {}), set: () => true }) }) };
setVoxelDetail(1);
await loadTestAssets(1);

const src = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
function extract(name) {
  const m = new RegExp(`\\n  (async )?${name}\\(([^)]*)\\) \\{`).exec(src);
  if (!m) throw new Error('method not found: ' + name);
  let i = m.index + m[0].length, depth = 1;
  while (depth > 0 && i < src.length) { const ch = src[i++]; if (ch === '{') depth++; else if (ch === '}') depth--; }
  return src.slice(m.index + 1, i);
}
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const names = ['applyWeatherRules', 'vsHoleOut', 'vsAdvance', 'vsBoardRows', 'showVersusResult', 'showVersusWaitFinal', 'showVersusFinal', 'vsRevive', 'vsTick', 'sendPose', 'vsHud', 'cyclePipView', 'cyclePipTarget', 'windClock', 'onRivalLeft', 'vsSync', 'onRoomUpdate', 'startVersus', 'disposeVersus', 'leaveVersus'];
const methods = new Function('THREE', 'esc', 'MODES', 'fmtToPar', 'PIP_VIEWS', 'CLUBS', 'RemotePlayer', 'Scoreboard', 'sanitizeCourse', 'cleanWeather',
  `return ({\n${names.map(extract).join(',\n')}\n});`)(THREE, esc, MODES, fmtToPar, PIP_VIEWS, CLUBS, RemotePlayer, Scoreboard, sanitizeCourse, cleanWeather);

let fails = 0;
const check = (n, ok, x = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!ok) fails++; };

const mat = makeVoxelMaterial();
const donor = new Golfer(mat);

const flat = { visualHeightAt: () => 0, heightAt: () => 0 };

function makeGame({ mode, players, meIdx = 0, nHoles = 3, host = true }) {
  const course = sanitizeCourse(randomCourse(mulberry32(4), nHoles, 'Flow Test', true, 'breezy'));
  const sent = [], modals = [], toasts = [], banners = [], loads = [];
  const el = () => ({ getBoundingClientRect: () => ({ left: 14, top: 132, right: 334, bottom: 332, width: 320, height: 200 }), textContent: '', innerHTML: '', style: { setProperty() {} }, classList: { _s: new Set(), toggle(c, on) { on ? this._s.add(c) : this._s.delete(c); }, add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, contains(c) { return this._s.has(c); } } });
  const ui = {
    el: { pip: el(), board: el(), hud: el(), pipName: el(), pipView: el(), pipFoot: el(), pipMsg: el() },
    cache: {}, set(k, e, t) { if (this.cache[k] !== t) { this.cache[k] = t; e.textContent = t; } },
    modal(html, buttons = []) { modals.push({ html, buttons }); this.open = true; }, closeModal() { this.open = false; modals.push({ closed: true }); },
    damageFlash() {}, toast(m) { toasts.push(m); }, banner(a, b) { banners.push([a, b]); },
  };
  const ids = players.map((_, i) => 'p' + (i + 1));
  const room = {
    code: 'ABCD', mode, status: 'playing', hostId: host ? ids[meIdx] : ids[(meIdx + 1) % ids.length], seed: 123456, startedAt: 1000, opts: { creatures: true }, course, max: 8, results: {},
    players: players.map((n, i) => ({ id: ids[i], name: n, color: ['#ffc15a', '#7ab8ff', '#ff7a7a'][i], left: false })),
  };
  const scene = new THREE.Scene();
  let clock = 1000;
  const g = Object.create(methods);
  Object.assign(g, {
    ui, course, scene, voxMat: mat, golfer: Object.assign(donor, {}), vs: null, holeIndex: 0, strokes: 0, hp: 100, maxHp: 100, state: 'aim', clubIdx: 0, time: 0,
    net: { id: ids[meIdx], connected: true, send: (m) => sent.push(m), serverNow: () => clock },
    netui: { close() {}, room: null, openLobby() { g.lobbyOpened = true; } },
    audio: { resume() {}, cup() {}, bad() {} }, fx: { firework() {} }, cupV: new THREE.Vector3(),
    enemies: { rate: 1, paused: false, clear() {}, resetSpawnTimer() {} }, dur: { reset() {}, scale: 1 },
    skyId: 'cloudy', weather: { spawn: 1, wear: 1, rewards: 1 }, applySky(id) { this.skyId = id; },
    ball: { pos: new THREE.Vector3(1, 0, 2), state: 'rest' }, ballMesh: { visible: true }, swing: { phase: 'idle' }, hole: { cup: { x: 10, z: 50 } },
    cancelSwing() {}, difficultyHole() { return 0; }, showTitle() { g.titleShown = true; },
    async loadHole(i) { loads.push(i); g.holeIndex = i; if (g.vs) { for (const r of g.vs.remotes.values()) r.setTerrain(flat); g.vs.phase = 'play'; g.vs.uiReady = false; g.vs.waitText = ''; } },
    seed: 0, inv: {}, card: [], kills: 0, score: 0, shapeByClub: {}, fromEditor: false, paused: false,
  });
  g.golfer.root.position.set(5, 0, 6); g.golfer.mode = 'swing'; g.golfer.back = 0.5; g.golfer.through = 0;
  return { g, room, ids, sent, modals, toasts, banners, loads, ui, setClock: (c) => (clock = c), lastModal: () => [...modals].reverse().find((m) => !m.closed) };
}

// ====================== match play ======================
{
  const t = makeGame({ mode: 'match', players: ['Me', 'Rival'] });
  const { g, room, ids, sent } = t;
  await g.startVersus(room);
  check('starting builds a session with a scoreboard, a rival and the shared seed', g.vs && g.vs.board.holes === 3 && g.vs.remotes.size === 1 && g.seed === 123456 && g.holeIndex === 0 && t.loads[0] === 0);
  check('the room option "creatures" is applied', g.enemies.paused === false);
  check('a banner announces the mode and the opponent', t.banners[0][0] === 'MATCH PLAY' && /Rival/.test(t.banners[0][1]));
  check('the rival window follows the only rival', g.vs.pipId === ids[1]);

  // pose broadcast
  g.state = 'aim'; sent.length = 0;
  for (let i = 0; i < 60; i++) g.vsTick(1 / 60);
  const poses = sent.filter((m) => m.t === 'pose');
  check('poses go out at ~15 per second', poses.length >= 14 && poses.length <= 17, poses.length + ' in one second');
  const p = poses[0];
  check('a pose carries hole, position, swing state, club and ball', p.h === 0 && p.x === 5 && p.z === 6 && p.m === 'swing' && p.b === 0.5 && p.cl === CLUBS[0].id && p.bx === 1 && p.bz === 2 && p.bh === 1 && p.bs === 0);
  sent.length = 0; g.state = 'loading';
  for (let i = 0; i < 30; i++) g.vsTick(1 / 60);
  check('nothing is broadcast while a hole is loading (the golfer is mid-teleport)', sent.length === 0);
  g.state = 'aim';

  // the rival's window
  const rival = g.vs.remotes.get(ids[1]);
  g.vsTick(0.3);
  check('before the rival reports in, the window says so', g.ui.el.pip.classList.contains('waiting') && /Waiting for Rival/.test(t.ui.el.pipMsg.textContent) && !g.vs.pipShow);
  rival.onPose({ id: ids[1], h: 0, x: 4, z: 9, yw: 0.2, m: 'swing', b: 0.6, th: 0, ws: 0, cl: 'DR', bx: 4, by: 0, bz: 9.5, bs: 0, bh: 1, cel: 0, dead: 0, st: 1 }, 0);
  rival.setTerrain(flat); rival.onPose({ id: ids[1], h: 0, x: 4, z: 9, yw: 0.2, m: 'swing', b: 0.6, th: 0, ws: 0, cl: 'DR', bx: 4, by: 0, bz: 9.5, bs: 0, bh: 1, cel: 0, dead: 0, st: 1 }, 0);
  g.vsTick(0.3);
  check('once they are on the same hole the window shows them live', g.vs.pipShow && !g.ui.el.pip.classList.contains('waiting') && t.ui.el.pipName.textContent === 'Rival' && t.ui.el.pipView.textContent === 'Side view');
  check('the caption has their stroke, distance to the pin and what they are doing', /Stroke 1 · .* m to pin · swinging/.test(t.ui.el.pipFoot.textContent), t.ui.el.pipFoot.textContent);
  g.cyclePipView(); g.vsTick(0.3);
  check('V cycles the camera angle', t.ui.el.pipView.textContent === 'Down the line' && g.vs.pipView === 1);
  g.cyclePipView(); g.cyclePipView(); g.vsTick(0.3);
  check('...and the last step hides the window', g.vs.pipView === 3 && g.ui.el.pip.classList.contains('hidden'));
  g.cyclePipView(); check('...then it comes back', g.vs.pipView === 0);
  rival.onPose({ id: ids[1], h: 1, x: 4, z: 9, yw: 0.2, m: 'idle', cl: 'DR', bx: 4, by: 0, bz: 9, bh: 1, st: 3 }, 0);
  g.vsTick(0.3);
  check('if the rival is on another hole the window says which', /on hole 2/.test(t.ui.el.pipMsg.textContent) && !g.vs.pipShow);
  rival.setTerrain(flat);
  rival.onPose({ id: ids[1], h: 0, x: 4, z: 9, yw: 0.2, m: 'walk', ws: 14, cl: 'DR', bx: 4, by: 0, bz: 9, bh: 1, st: 1 }, 0);

  // the scoreboard panel
  g.vsTick(0.3);
  check('match panel starts all square', /ALL SQUARE/.test(g.ui.el.board.innerHTML) && /You/.test(g.ui.el.board.innerHTML) && /Rival/.test(g.ui.el.board.innerHTML));

  // hole 1: I finish first
  g.strokes = 4; g.vsHoleOut();
  check('holing out sends the score to the server straight away', sent.some((m) => m.t === 'hole' && m.h === 0 && m.strokes === 4));
  check('...and is on my card at once, but no screen yet (the powerup picks come first)', g.vs.board.holesDone(ids[0]) === 1 && g.vs.phase === 'finishedHole' && !t.lastModal());
  g.vs.uiReady = true; g.vsAdvance();
  check('then I am told who I am waiting for (not a blocking dialog)', g.vs.phase === 'waitHole' && /waiting for/.test(g.vs.waitText) && /Rival/.test(g.vs.waitText) && !t.ui.open);
  // rival finishes with 5 -> I win the hole
  g.vs.board.record(ids[1], 0, 5); g.vsAdvance();
  const m1 = t.lastModal();
  check('when the rival finishes, I get the hole result', g.vs.phase === 'result' && /YOU WON THE HOLE/.test(m1.html) && /1 UP/.test(m1.html) && m1.buttons[0].label === 'NEXT HOLE');
  g.vsTick(0.3);
  check('the panel shows 1 UP and a green hole marker', /1 UP/.test(g.ui.el.board.innerHTML) && /class="w"/.test(g.ui.el.board.innerHTML));
  m1.buttons[0].cb();
  check('NEXT HOLE loads the next hole and goes back to playing', t.loads.at(-1) === 1 && g.vs.phase === 'play');

  // hole 2: rival finishes first and I come in later; halved
  g.vs.board.record(ids[1], 1, 4); g.vsAdvance();
  check('the rival finishing first changes nothing for me', g.vs.phase === 'play' && !t.ui.open);
  g.strokes = 4; g.vsHoleOut(); g.vs.uiReady = true; g.vsAdvance();
  check('finishing second goes straight to the result (the rival is already done)', g.vs.phase === 'result' && /HOLE HALVED/.test(t.lastModal().html));
  t.lastModal().buttons[0].cb();

  // hole 3 (last): rival quits -> I win by forfeit
  g.onRivalLeft({ id: ids[1] });
  const fm = t.lastModal();
  check('a rival quitting mid-hole ends the match at once with a win for me', g.vs.phase === 'final' && /VICTORY/.test(fm.html) && /YOU WIN by forfeit/.test(fm.html), fm.html.match(/YOU WIN[^<]*/)?.[0]);
  check('...with a toast and the scorecard', t.toasts.some((x) => /Rival left/.test(x)) && /Flow Test/.test(fm.html) && /<table/.test(fm.html));
  check('the host gets PLAY AGAIN and LEAVE', fm.buttons.map((b) => b.label).join() === 'PLAY AGAIN,LEAVE');
  fm.buttons[0].cb();
  check('PLAY AGAIN asks the server for a rematch lobby', sent.at(-1).t === 'again');
  // server answers with the lobby
  g.onRoomUpdate({ ...room, status: 'lobby', players: room.players });
  check('the lobby snapshot takes everyone back to the lobby screen', g.vs === null && g.titleShown && g.lobbyOpened);
}
{
  // match decided on the scoreboard: 2 up with 1 to play is over in a 3-hole match
  const t = makeGame({ mode: 'match', players: ['Me', 'Rival'] });
  const { g, ids } = t;
  await g.startVersus(t.room);
  g.vs.board.record(ids[1], 0, 5); g.strokes = 4; g.vsHoleOut(); g.vs.uiReady = true; g.vsAdvance();
  t.lastModal().buttons[0].cb();
  g.vs.board.record(ids[1], 1, 6); g.strokes = 4; g.vsHoleOut(); g.vs.uiReady = true; g.vsAdvance();
  const f = t.lastModal();
  check('winning 2&1 ends the match on the spot (final screen, not a "next hole")', g.vs.phase === 'final' && /YOU WIN 2&amp;1|YOU WIN 2&1/.test(f.html), f.html.match(/YOU WIN[^<]*/)?.[0]);
}
{
  // a final that is a loss, shown to the other seat (not the host)
  const t = makeGame({ mode: 'match', players: ['Host', 'Me'], meIdx: 1, host: false });
  const { g, ids } = t;
  await g.startVersus(t.room);
  g.vs.board.record(ids[0], 0, 3); g.strokes = 5; g.vsHoleOut(); g.vs.uiReady = true; g.vsAdvance();
  t.lastModal().buttons[0].cb();
  g.vs.board.record(ids[0], 1, 3); g.strokes = 5; g.vsHoleOut(); g.vs.uiReady = true; g.vsAdvance();
  const f = t.lastModal();
  check('losing shows DEFEAT, no rematch button for a guest', /DEFEAT/.test(f.html) && /YOU LOSE/.test(f.html) && f.buttons.map((b) => b.label).join() === 'LEAVE' && /host can start a rematch/.test(f.html));
  f.buttons[0].cb();
  check('LEAVE tells the server and returns to the menu', t.sent.at(-1).t === 'leave' && g.vs === null && g.titleShown);
}

// ====================== stroke play ======================
{
  const t = makeGame({ mode: 'stroke', players: ['Me', 'Ann', 'Bo'], nHoles: 2 });
  const { g, ids, sent } = t;
  await g.startVersus(t.room);
  check('three golfers: two rivals, the window starts on the first', g.vs.remotes.size === 2 && g.vs.pipId === ids[1]);
  g.cyclePipTarget();
  check('Tab watches the next golfer', g.vs.pipId === ids[2] && t.toasts.at(-1) === 'Watching Bo');
  g.cyclePipTarget(); check('...and wraps around', g.vs.pipId === ids[1]);
  g.vsTick(0.3);
  check('the leaderboard lists everyone', ['Me', 'Ann', 'Bo'].every((n) => g.ui.el.board.innerHTML.includes(n)) && /Stroke play/.test(g.ui.el.board.innerHTML));

  g.strokes = 3; g.vsHoleOut(); g.vs.uiReady = true; g.vsAdvance();     // hole 1 (par from course)
  const m = t.lastModal();
  check('stroke play goes straight to my result with the standings and NEXT HOLE (no waiting for others)', g.vs.phase === 'result' && /<table/.test(m.html) && m.buttons[0].label === 'NEXT HOLE');
  m.buttons[0].cb();
  g.vs.board.record(ids[1], 0, 6); g.vs.board.record(ids[2], 0, 4);
  g.vsTick(0.3);
  const html = g.ui.el.board.innerHTML;
  check('the leaderboard ranks me first after a good hole', html.indexOf('Me') < html.indexOf('Bo') && html.indexOf('Bo') < html.indexOf('Ann'));
  // last hole
  g.strokes = 5; g.vsHoleOut(); g.vs.uiReady = true; g.vsAdvance();
  check('finishing while others are still playing shows a waiting screen listing them', g.vs.phase === 'waitFinal' && /Still playing/.test(t.lastModal().html) && /Ann/.test(t.lastModal().html) && /Bo/.test(t.lastModal().html));
  g.vs.board.record(ids[1], 1, 4); g.vsAdvance();
  check('...which updates as they finish', /Still playing: <b[^>]*>Bo</.test(t.lastModal().html));
  g.vs.board.record(ids[2], 1, 4); g.vsAdvance();
  const f = t.lastModal();
  check('the last finisher triggers the final results', g.vs.phase === 'final' && /TIED FOR FIRST|YOU WIN|FINISH/.test(f.html) && /wins with|tie on/.test(f.html), g.vs.phase + ' ' + f.html.replace(/<table[\s\S]*/, '').slice(0, 300));
  const rows = [...f.html.matchAll(/<tr style="[^"]*"><td[^>]*><i class="dot"[^>]*><\/i>(\w+)/g)].map((x) => x[1]);
  check('the scorecard is ordered by result', rows.length === 3 && rows[0] === g.vs.board.standings()[0].name, rows.join());
}
{
  // dropping out
  const t = makeGame({ mode: 'stroke', players: ['Me', 'Ann'], nHoles: 2 });
  const { g, ids } = t;
  await g.startVersus(t.room);
  g.strokes = 4; g.vsHoleOut(); g.vs.uiReady = true; g.vsAdvance(); t.lastModal().buttons[0].cb();
  g.strokes = 4; g.vsHoleOut(); g.vs.uiReady = true; g.vsAdvance();
  check('waiting for a player who then disconnects', g.vs.phase === 'waitFinal');
  g.onRivalLeft({ id: ids[1] });
  check('...ends the game for me: the one who left is DNF', g.vs.phase === 'final' && /\(left\)/.test(t.lastModal().html));
}

// ====================== misc ======================
{
  const t = makeGame({ mode: 'stroke', players: ['Me', 'Ann'] });
  const { g } = t;
  await g.startVersus(t.room);
  g.strokes = 2; g.hp = 0; g.vsRevive();
  check('dying in multiplayer costs two strokes and a partial heal instead of ending the round', g.strokes === 4 && g.hp === 60 && g.vs !== null);
  check('wind clock: server time since the game began (same gusts for everyone)', (() => { t.setClock(1000 + 12500); return Math.abs(g.windClock() - 12.5) < 1e-9; })());
  g.net.connected = false;
  g.time = 33;
  check('...and falls back to the local clock when offline', g.windClock() === 33);
  g.disposeVersus();
  check('disposing cleans everything up', g.vs === null && g.enemies.paused === false && g.windClock() === 33 && g.scene.children.every((c) => c.type !== 'Sprite'));
}
{
  const t = makeGame({ mode: 'stroke', players: ['Me', 'Ann'] });
  t.room.opts.creatures = false;
  await t.g.startVersus(t.room);
  check('a room with creatures off pauses spawning', t.g.enemies.paused === true);
  t.g.vs.dirty = false; t.g.vs.pipT = 5;
  t.g.net.connected = false; t.g.vs.offline = true; t.g.vs.dirty = true; t.g.vsTick(0.01);
  check('an offline game says so on the scoreboard', /offline/.test(t.g.ui.el.board.innerHTML));
}

console.log(fails ? `\n${fails} FAILED` : '\nall multiplayer-flow checks passed');
process.exit(fails ? 1 : 0);





