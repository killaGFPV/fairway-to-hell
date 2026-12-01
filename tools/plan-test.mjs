import * as THREE from 'three';
import { generateHole } from '../src/course.js';
import { Terrain, SURF } from '../src/terrain.js';
import { CLUBS, evalLie, previewShot, previewPutt } from '../src/physics.js';
import { ShotPlanner } from '../src/shotplan.js';
import { LATE, ZONE, SLOW, markerSpeed, markerError, shapeLabel } from '../src/swingmeter.js';
import { mulberry32 } from '../src/util.js';
import { setVoxelDetail } from '../src/voxel.js';
setVoxelDetail(1);

let fails = 0;
const check = (n, ok, x = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!ok) fails++; };

// ===================== the third-click window =====================
console.log('Third-click window (shot shaping)');
const old = { LATE: 0.16, ZONE: 0.035, base: 0.55 };
const tWin = (late, zone, base, slow) => {                      // seconds the marker spends between the centre band and the end of the late side
  let t = 0, v = zone; const dt = 1e-3;
  while (v < late) { v += dt * (slow ? markerSpeed(-v, base) : base); t += dt; }
  return t;
};
const oldLate = (old.LATE - old.ZONE) / old.base;
const newLate = tWin(LATE, ZONE, 0.55, true);
console.log(`   slice side: ${oldLate.toFixed(2)} s (old)  ->  ${newLate.toFixed(2)} s (new)   |   range ${old.LATE} -> ${LATE} units, centre band +-${old.ZONE} -> +-${ZONE}`);
check('the shaping window lasts more than twice as long as before', newLate > oldLate * 2, `${(newLate / oldLate).toFixed(1)}x`);
check('the straight band is wider', ZONE > old.ZONE);
check('...and in time, the centre band is easier to hit (more ms to land the marker)', (2 * ZONE) / (0.55 * SLOW) > (2 * old.ZONE) / old.base, `${((2 * ZONE) / (0.55 * SLOW) * 1000).toFixed(0)} ms vs ${((2 * old.ZONE) / old.base * 1000).toFixed(0)} ms`);
check('the marker slows inside the window but never crawls', markerSpeed(0, 1) === SLOW && markerSpeed(0.0, 1) > 0.7 && markerSpeed(1, 1) > 0.99);
check('straight inside the centre band, both sides', markerError(0, 1) === 0 && markerError(ZONE, 1) === 0 && markerError(-ZONE, 1) === 0);
check('early = hook (negative), late = slice (positive)', markerError(0.2, 1) < 0 && markerError(-0.2, 1) > 0);
check('full hook reached at the far early edge', Math.abs(markerError(LATE, 1) + 1) < 1e-9);
check('slice grows smoothly to full by the end of the window', markerError(-LATE, 1) >= 1 && markerError(-LATE, 1) <= 1.16);
let monotone = true, prev = -9;
for (let v = 0.45; v >= -0.35; v -= 0.005) { const e = markerError(v, 1); if (e < prev - 1e-9) monotone = false; prev = e; }
check('error rises smoothly and monotonically from hook through straight to slice (no jumps)', monotone);
let maxJump = 0; prev = markerError(0.4, 1);
for (let v = 0.4; v >= -0.35; v -= 0.001) { const e = markerError(v, 1); maxJump = Math.max(maxJump, Math.abs(e - prev)); prev = e; }
check('no sudden jumps in shaping between neighbouring marker positions', maxJump < 0.025, maxJump.toFixed(3));
check('a soft chip (power 0.2) can still be hooked fully', Math.abs(markerError(0.2, 0.2) + 1) < 1e-9 && markerError(0.2, 0.2) < markerError(0.12, 0.2));
check('labels: straight / hook / slice', shapeLabel(0).text === 'STRAIGHT' && /^HOOK 50%/.test(shapeLabel(-0.5).text) && /^SLICE 30%/.test(shapeLabel(0.3).text) && /MIS-HIT/.test(shapeLabel(1.14).text));

// ===================== distance planning =====================
console.log('\nDistance planning (simulated with the real physics)');
const club = (id) => CLUBS.find((c) => c.id === id);
const calm = { x: 0, z: 0 };

// ---- flat ground: the algorithm itself
const flat = { heightAt: () => 0, normalAt: (x, z, o) => o.set(0, 1, 0), surfaceAt: () => 0, inBounds: () => true, roughness: () => 0 };
const f0 = new THREE.Vector3(0, 0.09, 0), flie = evalLie(flat, 0, 0);
const fctx = (id, extra = {}) => ({ terrain: flat, wind: calm, from: f0, club: club(id), yaw: 0, lie: flie, mods: {}, shape: 'normal', ...extra });
const truthFlat = (c, p) => { const r = previewShot(flat, c.wind, f0, c.club, p, c.yaw, flie, c.mods, c.shape).landed; return Math.hypot(r.x - f0.x, r.z - f0.z); };

let worstRel = 0;
for (const id of ['DR', '5I', 'PW']) for (const p of [0.3, 0.6, 1.0]) {
  const a = previewShot(flat, calm, f0, club(id), p, 0, flie, {}, 'normal', { fast: true }).landed, b = previewShot(flat, calm, f0, club(id), p, 0, flie, {}, 'normal').landed;
  worstRel = Math.max(worstRel, Math.abs(Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z)) / Math.hypot(b.x, b.z));
}
check('the cheap integration used for the table agrees with the exact one within 1.5%', worstRel < 0.015, `${(worstRel * 100).toFixed(2)}% worst`);
let pl = new ShotPlanner(), t0 = performance.now();
pl.ensure(fctx('DR')); const tDriver = performance.now() - t0;
console.log(`   table build: driver ${tDriver.toFixed(0)} ms (rebuilt only when club/aim/lie/shape/wind change)`);
check('a table build costs only a few milliseconds', tDriver < 60);
const c7 = fctx('7I'); pl = new ShotPlanner(); pl.ensure(c7); const s1 = pl.sims;
check('unchanged situation does not re-simulate; changing the aim does', pl.ensure(c7) === false && pl.sims === s1 && pl.ensure(fctx('7I', { yaw: 0.05 })) === true);
for (const id of ['DR', '3W', '5I', '7I', '9I', 'PW', 'SW']) {
  const planner = new ShotPlanner(), c = fctx(id); planner.ensure(c);
  const max = planner.maxDistance;
  let eTable = 0, eExact = 0;
  for (let k = 1; k <= 11; k++) {
    const target = max * (0.1 + 0.08 * k);                                   // 18% .. 98% of the club's range
    eTable = Math.max(eTable, Math.abs(truthFlat(c, planner.solve(c, target, false).power) - target));
    eExact = Math.max(eExact, Math.abs(truthFlat(c, planner.solve(c, target, true).power) - target));
  }
  console.log(`   ${id.padEnd(3)} range ${max.toFixed(0).padStart(3)} m: worst miss  table ${eTable.toFixed(1)} m  ->  with exact polish ${eExact.toFixed(2)} m`);
  check(`${id}: the power shown lands within 1 m of any target (within 3% of range from the table alone)`, eExact < 1.0 && eTable < max * 0.03);
}
const target = 140;
const pCalm = new ShotPlanner().solve(fctx('5I'), target).power;
const pHead = new ShotPlanner().solve(fctx('5I', { wind: { x: 0, z: -9 } }), target).power;
const pTail = new ShotPlanner().solve(fctx('5I', { wind: { x: 0, z: 9 } }), target).power;
console.log(`   5-iron to ${target} m: calm ${(pCalm * 100).toFixed(0)}% | 9 m/s headwind ${(pHead * 100).toFixed(0)}% | 9 m/s tailwind ${(pTail * 100).toFixed(0)}%`);
check('a headwind needs clearly more power than calm', pHead > pCalm + 0.05);
const tailCtx = fctx('5I', { wind: { x: 0, z: 9 } });
check('whatever the wind does, the power shown for a tailwind still lands on the target', Math.abs(truthFlat(tailCtx, new ShotPlanner().solve(tailCtx, target, true).power) - target) < 1.0);
const pStinger = new ShotPlanner().solve(fctx('7I', { shape: 'stinger' }), 110).power, pNorm = new ShotPlanner().solve(fctx('7I'), 110).power;
check('the planner knows shot shapes: a stinger needs different power than a stock shot for the same carry', Math.abs(pStinger - pNorm) > 0.01, `${(pNorm * 100).toFixed(0)}% vs ${(pStinger * 100).toFixed(0)}%`);
const unreachable = new ShotPlanner().solve(fctx('SW'), 300);
check('an unreachable distance is flagged and capped at full power', unreachable.reachable === false && unreachable.power === 1 && unreachable.max < 100, `max ${unreachable.max.toFixed(0)} m`);
const small = new ShotPlanner().solve(fctx('SW'), 12);
check('a very short target gives a small, sensible power', small.power > 0.02 && small.power < 0.4, `${(small.power * 100).toFixed(0)}%`);

// ---- real terrain: hills make distance-vs-power lumpy (a ridge ahead cuts the carry short), so an exact answer may not exist.
console.log('\nOn real, hilly terrain');
const hole = generateHole(1, 5, 0.8);
const T = new Terrain(hole.terrain, { shadows: false });
const from = new THREE.Vector3(0, T.heightAt(0, 12) + 0.09, 12), lie = evalLie(T, from.x, from.z);
const tctx = (id, extra = {}) => ({ terrain: T, wind: calm, from, club: club(id), yaw: 0.2, lie, mods: {}, shape: 'normal', ...extra });
const truthT = (c, p) => { const r = previewShot(T, c.wind, from, c.club, p, c.yaw, lie, c.mods, c.shape).landed; return Math.hypot(r.x - from.x, r.z - from.z); };
const rng = mulberry32(7);
for (const id of ['DR', '5I', '9I']) {
  const planner = new ShotPlanner(), c = tctx(id); planner.ensure(c);
  const scan = []; for (let p = 0.04; p <= 1.0001; p += 0.02) scan.push(truthT(c, p));          // brute-force every power
  let worstExtra = 0;
  for (let k = 0; k < 12; k++) {
    const target = planner.maxDistance * (0.12 + rng() * 0.8);
    const got = Math.abs(truthT(c, planner.solve(c, target, true).power) - target);
    const bestPossible = Math.min(...scan.map((d) => Math.abs(d - target)));
    worstExtra = Math.max(worstExtra, got - bestPossible);
  }
  check(`${id}: never worse than 3 m off the closest distance achievable at ANY power`, worstExtra < 3, `${worstExtra.toFixed(2)} m worse than the best possible`);
}

// ---- putts: slope is simulated
console.log('\nPutts on a sloped green');
const gx = hole.green.x, gz = hole.green.z;
let ps = null, pyaw = 0, grade = 0;
for (let a = 0; a < 120 && !ps; a++) {
  const x = gx + Math.cos(a) * 5, z = gz + Math.sin(a) * 5, e = 0.6;
  const sx = (T.heightAt(x + e, z) - T.heightAt(x - e, z)) / (2 * e), sz = (T.heightAt(x, z + e) - T.heightAt(x, z - e)) / (2 * e), g = Math.hypot(sx, sz);
  if (T.surfaceAt(x, z) === SURF.GREEN && g > 0.012 && g < 0.045) { ps = new THREE.Vector3(x, T.heightAt(x, z) + 0.09, z); pyaw = Math.atan2(sx, sz); grade = g; }   // yaw points UPHILL
}
if (!ps) throw new Error('no moderately sloped green found for the putting test');
console.log(`   test slope: ${(grade * 100).toFixed(1)}% grade`);
const lieS = evalLie(T, ps.x, ps.z), PT = club('PT');
const up = { terrain: T, wind: calm, from: ps, club: PT, yaw: pyaw, lie: lieS, mods: {}, shape: 'normal' };
const down = { ...up, yaw: pyaw + Math.PI };
const roll = (c, p) => previewPutt(T, ps, PT, p, c.yaw, lieS).dist;
const pu = new ShotPlanner().solve(up, 6, true).power, pd = new ShotPlanner().solve(down, 6, true).power;
console.log(`   rolling 6 m: uphill ${(pu * 100).toFixed(0)}% power, downhill ${(pd * 100).toFixed(0)}% power`);
check('uphill needs more power than downhill for the same distance (slope is simulated)', pu > pd + 0.02);
check('the uphill putt power shown really rolls ~6 m (within 0.6 m)', Math.abs(roll(up, pu) - 6) < 0.6, `${roll(up, pu).toFixed(2)} m`);
check('the downhill putt power shown really rolls ~6 m (within 0.6 m)', Math.abs(roll(down, pd) - 6) < 0.6, `${roll(down, pd).toFixed(2)} m`);
const pp = new ShotPlanner(); pp.ensure(up);
check('putt distance rises with power', pp.distanceFor(0.8) > pp.distanceFor(0.4) && pp.distanceFor(0.4) > pp.distanceFor(0.1));
// a slope far steeper than the green's rolling resistance (ball rolls back): must still give an answer, never NaN
const steep = new THREE.Vector3(gx + 4, T.heightAt(gx + 4, gz) + 0.09, gz);
const sp = new ShotPlanner().solve({ ...up, from: steep, yaw: 0 }, 5, true);
check('an awkward putt never produces NaN or an out-of-range power', Number.isFinite(sp.power) && sp.power >= 0 && sp.power <= 1);

console.log(fails ? `\n${fails} FAILED` : '\nall planning checks passed');
process.exit(fails ? 1 : 0);