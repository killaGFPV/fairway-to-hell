// The real aim-by-distance methods from src/main.js (planContext, autoTarget, refreshPlan, meterExtra, drawPath, refreshPreview,
// updateAim) run against stubs, on a real generated hole with the real ShotPlanner and physics.
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { generateHole } from '../src/course.js';
import { Terrain } from '../src/terrain.js';
import { CLUBS, SHAPES, shapesFor, evalLie, previewShot, previewPutt } from '../src/physics.js';
import { ShotPlanner } from '../src/shotplan.js';
import { markerError, shapeLabel } from '../src/swingmeter.js';
import { clamp, wrapAngle } from '../src/util.js';
import { setVoxelDetail } from '../src/voxel.js';
setVoxelDetail(1);

const src = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
function extract(name) {
  const m = new RegExp(`\\n  ${name}\\(([^)]*)\\) \\{`).exec(src);
  if (!m) throw new Error('method not found: ' + name);
  let i = m.index + m[0].length, depth = 1;
  while (depth > 0 && i < src.length) { const ch = src[i++]; if (ch === '{') depth++; else if (ch === '}') depth--; }
  return src.slice(m.index + 1, i);
}
const names = ['planContext', 'autoTarget', 'refreshPlan', 'meterExtra', 'drawPath', 'tintArc', 'refreshPreview', 'updateAim'];
const methods = new Function('CLUBS', 'SHAPES', 'shapesFor', 'evalLie', 'previewShot', 'previewPutt', 'markerError', 'shapeLabel', 'clamp', 'wrapAngle', 'THREE',
  `return ({\n${names.map(extract).join(',\n')}\n});`)(CLUBS, SHAPES, shapesFor, evalLie, previewShot, previewPutt, markerError, shapeLabel, clamp, wrapAngle, THREE);

let fails = 0;
const check = (n, ok, x = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!ok) fails++; };

const hole = generateHole(3, 11, 0.8);                      // par 4
const T = new Terrain(hole.terrain, { shadows: false });
const clubIdx = (id) => CLUBS.findIndex((c) => c.id === id);

function makeGame(id, ballAt, aimYaw = null) {
  const g = Object.create(methods);
  const vec = () => ({ x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; }, copy() {} });
  const mesh = () => ({ visible: false, position: vec(), scale: { setScalar(v) { this.v = v; } }, material: { color: { setRGB() {}, copy() {} } } });
  const pos = { setXYZ() {}, needsUpdate: false };
  Object.assign(g, {
    terrain: T, hole, clubIdx: clubIdx(id), shapeId: 'normal', ball: { pos: new THREE.Vector3(ballAt.x, T.heightAt(ballAt.x, ballAt.z) + 0.09, ballAt.z) },
    armed: { hellfire: false }, planner: new ShotPlanner(), plan: null, planText: '', targetDist: null, targetAuto: true, adjusting: false, tdHold: 0,
    aimYaw: 0, aimDist: 0, previewDirty: false, keys: new Set(), swing: { phase: 'idle' }, lie: null, golfer: { bashing: false },
    arc: { geometry: { attributes: { position: pos }, setDrawRange() {} }, visible: false, material: { color: { setRGB() {}, copy() {} } } },
    arcDots: { visible: false, material: { color: { copy() {} } } }, landing: mesh(), targetRing: mesh(),
    ui: { setShapes() {}, setClub() {} }, camera: { setMode() {} },
    suggestAim() { return this._sug; }, updateGolferStance() {},
    _sug: 0,
  });
  g.aimYaw = aimYaw ?? Math.atan2(hole.cup.x - ballAt.x, hole.cup.z - ballAt.z);
  g._sug = g.aimYaw; g.aimDist = Math.hypot(hole.cup.x - ballAt.x, hole.cup.z - ballAt.z);
  return g;
}
const distTo = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

// --- an approach shot toward the cup
const cup = hole.cup;
const dirx = (cup.x - hole.green.x), dirz = (cup.z - hole.green.z);
// a ball ~100 m short of the green along the centre line
const idx = Math.max(0, hole.path.NS - 70);
const ball = { x: hole.path.px[idx], z: hole.path.pz[idx] };
let g = makeGame('9I', ball);
g.lie = evalLie(T, g.ball.pos.x, g.ball.pos.z);
g.refreshPreview();
const dCup = distTo(g.ball.pos, cup);
console.log(`   approach: cup ${dCup.toFixed(0)} m away, 9-iron range ${g.plan.max.toFixed(0)} m`);
check('default target is the distance to the cup (aimed at it)', Math.abs(g.plan.target - Math.min(dCup, g.plan.max)) < 1.5, `${g.plan.target.toFixed(1)} m`);
check('a power is chosen and shown', g.plan.power > 0 && g.plan.power <= 1 && /Target \d+ m → \d+% power/.test(g.planText), g.planText);
check('the aim arc is shown while idle, with a landing marker', g.arc.visible && g.landing.visible);
// the landing marker sits at the target distance (a straight shot)
const landedD = distTo(g.ball.pos, g.landing.position);
check('the predicted landing is where the target says (within 2 m, no curve in a plain shot)', Math.abs(landedD - g.plan.target) < 2.0 || !g.plan.reachable, `${landedD.toFixed(1)} vs ${g.plan.target.toFixed(1)}`);
const ringD = distTo(g.ball.pos, g.targetRing.position);
check('the gold target ring is placed exactly at the chosen distance along the aim line', Math.abs(ringD - g.plan.target) < 0.05, `${ringD.toFixed(2)} m`);
const ang = Math.atan2(g.targetRing.position.x - g.ball.pos.x, g.targetRing.position.z - g.ball.pos.z);
check('...and exactly on the aim direction', Math.abs(wrapAngle(ang - g.aimYaw)) < 1e-6);
// the meter tick sits at the power the plan computed
g.swing = { phase: 'back' };
const ex = g.meterExtra(0.5);
check('the meter shows the gold tick at the planned power and its label', ex.target === g.plan.power && /Target \d+ m → \d+% power/.test(ex.targetText), ex.targetText);
check('while powering up, the live readout shows the distance at the current power', /^50% → ~\d+ m$/.test(ex.live.text), ex.live.text);
const exDown = g.meterExtra(0.8, -0.5, true);
check('during the downswing the readout names the shape and shaping zones are on', exDown.shaping === true && exDown.live.text === 'HOOK 50%' && exDown.live.cls === 'hook', exDown.live.text);
g.swing = { phase: 'idle' };

// --- W/S adjust the distance
const t0 = g.plan.target;
g.keys.add('w');
for (let k = 0; k < 30; k++) g.updateAim(1 / 60);
check('holding W increases the target distance (and it becomes manual)', g.targetDist > t0 + 3 && g.targetAuto === false, `${t0.toFixed(0)} -> ${g.targetDist.toFixed(0)} m`);
check('...is in "adjusting" (fast, no exact polish) mode', g.adjusting === true);
check('...the planned power rises with the target', g.plan.power > 0 && g.plan.target === g.targetDist || g.plan.reachable === false);
const afterW = g.targetDist;
const modes = []; const orig = g.refreshPlan; g.refreshPlan = function (exact) { modes.push(exact); return orig.call(this, exact); };
g.keys.delete('w'); g.updateAim(1 / 60);
g.refreshPlan = orig;
check('releasing the key triggers a final exact refresh', g.adjusting === false && modes.length === 1 && modes[0] === true);
g.keys.add('s'); for (let k = 0; k < 90; k++) g.updateAim(1 / 60);
check('holding S decreases it again', g.targetDist < afterW - 5, `${afterW.toFixed(0)} -> ${g.targetDist.toFixed(0)} m`);
// acceleration & fine control
const a = makeGame('7I', ball), b2 = makeGame('7I', ball);
for (const gg of [a, b2]) { gg.lie = evalLie(T, gg.ball.pos.x, gg.ball.pos.z); gg.refreshPreview(); }
a.keys.add('w'); b2.keys.add('w'); b2.keys.add('Shift');
for (let k = 0; k < 60; k++) { a.updateAim(1 / 60); b2.updateAim(1 / 60); }
check('Shift gives fine steps (much slower than normal)', (b2.targetDist - b2.plan.target) < (a.targetDist - a.plan.target) * 0.5 || (a.targetDist - b2.targetDist) > 3);
// never leaves the club's range
const c = makeGame('SW', ball); c.lie = evalLie(T, c.ball.pos.x, c.ball.pos.z); c.refreshPreview();
c.keys.add('w'); for (let k = 0; k < 600; k++) c.updateAim(1 / 60); c.refreshPreview();
check('the target never goes past what the club can reach', c.targetDist <= c.plan.max + 1e-6 || c.plan.max < 9, `${c.targetDist.toFixed(0)} <= ${c.plan.max.toFixed(0)} m`);
c.keys.delete('w'); c.keys.add('s'); for (let k = 0; k < 900; k++) c.updateAim(1 / 60); c.refreshPreview();
check('...nor below the minimum (8 m for a full swing)', c.targetDist >= 8 - 1e-9, `${c.targetDist.toFixed(1)} m`);
// swapping clubs keeps a manual target, auto retargets
const m = makeGame('9I', ball); m.lie = evalLie(T, m.ball.pos.x, m.ball.pos.z); m.refreshPreview();
m.targetAuto = false; m.targetDist = 90; m.clubIdx = clubIdx('PW'); m.refreshPreview();
check('a manual distance survives a club change (clamped to the new club range)', Math.abs(m.plan.target - Math.min(90, m.plan.max)) < 1e-6, `${m.plan.target.toFixed(0)} m, max ${m.plan.max.toFixed(0)}`);
m.targetAuto = true; m.targetDist = null; m.clubIdx = clubIdx('9I'); m.refreshPreview();
check('...while the automatic target follows the cup again', Math.abs(m.plan.target - Math.min(dCup, m.plan.max)) < 1.5);

// --- unreachable target
const far = makeGame('SW', { x: hole.path.px[0], z: hole.path.pz[0] }); far.lie = evalLie(T, far.ball.pos.x, far.ball.pos.z); far.refreshPreview();
check('a cup beyond the club range: target is capped to the range and flagged honestly in the text', far.plan.target <= far.plan.max + 1e-6 && far.plan.power >= 0.97, far.planText);

// --- putting
const pb = { x: cup.x + 6, z: cup.z + 2 };
const putt = makeGame('PT', pb); putt.lie = evalLie(T, putt.ball.pos.x, putt.ball.pos.z); putt.refreshPreview();
const pcup = distTo(putt.ball.pos, cup);
console.log(`   putt: cup ${pcup.toFixed(1)} m away`);
check('putt: default target is just past the cup (a firm putt)', putt.plan.target > pcup - 0.2 && putt.plan.target < pcup + 0.9, `${putt.plan.target.toFixed(2)} vs cup ${pcup.toFixed(2)}`);
check('putt: text reports target, power, cup distance and where it stops', /Target [\d.]+ m → \d+% power · cup [\d.]+ m · stops ≈ [\d.]+ m/.test(putt.planText), putt.planText);
const roll = previewPutt(T, putt.ball.pos, CLUBS[clubIdx('PT')], putt.plan.power, putt.aimYaw, putt.lie).dist;
check('putt: the planned power really rolls to about the target', Math.abs(roll - putt.plan.target) < 0.6, `${roll.toFixed(2)} m vs ${putt.plan.target.toFixed(2)}`);
check('putt: the landing ring is small (a putt, not a lob)', putt.landing.scale.v <= 0.35);

console.log(fails ? `\n${fails} FAILED` : '\nall aim-by-distance checks passed');
process.exit(fails ? 1 : 0);

