import * as THREE from 'three';
import { generateHole } from '../src/course.js';
import { Terrain, SURF } from '../src/terrain.js';
import { CLUBS, evalLie, previewShot, previewPutt } from '../src/physics.js';
import { ShotPlanner } from '../src/shotplan.js';
import { setVoxelDetail } from '../src/voxel.js';
setVoxelDetail(1);
const club = (id) => CLUBS.find((c) => c.id === id);

// 1) flat ground: algorithm sanity
const flat = { heightAt: () => 0, normalAt: (x, z, o) => o.set(0, 1, 0), surfaceAt: () => 0, inBounds: () => true, roughness: () => 0 };
const from = new THREE.Vector3(0, 0.09, 0), lie = evalLie(flat, 0, 0);
const ctx = (id, extra = {}) => ({ terrain: flat, wind: { x: 0, z: 0 }, from, club: club(id), yaw: 0, lie, mods: {}, shape: 'normal', ...extra });
console.log('FLAT GROUND');
for (const id of ['DR', '5I', 'PW']) {
  const pl = new ShotPlanner(); pl.ensure(ctx(id));
  const row = [0.2, 0.4, 0.6, 0.8, 1.0].map((p) => `${(p * 100).toFixed(0)}%=${pl.distanceFor(p).toFixed(0)}m`).join('  ');
  const monotone = pl.table.every((r, i) => i === 0 || r.d >= pl.table[i - 1].d);
  console.log(`  ${id}: ${row}  monotone=${monotone}`);
}
let worst = 0;
for (const id of ['DR', '3W', '5I', '7I', '9I', 'PW', 'SW']) {
  const pl = new ShotPlanner(), c = ctx(id); pl.ensure(c);
  let e = 0;
  for (let k = 1; k <= 12; k++) {
    const target = pl.maxDistance * (0.1 + 0.08 * k);
    const sol = pl.solve(c, target, true);
    const r = previewShot(flat, c.wind, from, c.club, sol.power, 0, lie, {}, 'normal').landed;
    e = Math.max(e, Math.abs(Math.hypot(r.x, r.z) - target));
  }
  worst = Math.max(worst, e);
  console.log(`  ${id.padEnd(3)} max ${pl.maxDistance.toFixed(0)} m  worst miss after exact polish ${e.toFixed(2)} m`);
}
const hw = new ShotPlanner().solve(ctx('5I', { wind: { x: 0, z: -9 } }), 140).power, cm = new ShotPlanner().solve(ctx('5I'), 140).power, tw = new ShotPlanner().solve(ctx('5I', { wind: { x: 0, z: 9 } }), 140).power;
console.log(`  5I to 140 m: calm ${(cm * 100).toFixed(0)}%  headwind ${(hw * 100).toFixed(0)}%  tailwind ${(tw * 100).toFixed(0)}%`);

// 2) the putt case: compare fast vs exact table distances on a real slope
console.log('\nPUTT ON A SLOPE');
const hole = generateHole(1, 5, 0.8); const T = new Terrain(hole.terrain, { shadows: false });
const gx = hole.green.x, gz = hole.green.z;
let start = null, yaw = 0;
for (let a = 0; a < 60 && !start; a++) {
  const x = gx + Math.cos(a) * 6, z = gz + Math.sin(a) * 6, e = 0.6;
  const sx = (T.heightAt(x + e, z) - T.heightAt(x - e, z)) / (2 * e), sz = (T.heightAt(x, z + e) - T.heightAt(x, z - e)) / (2 * e);
  if (T.surfaceAt(x, z) === SURF.GREEN && Math.hypot(sx, sz) > 0.025) { start = new THREE.Vector3(x, T.heightAt(x, z) + 0.09, z); yaw = Math.atan2(sx, sz); console.log(`  start slope ${(Math.hypot(sx, sz) * 100).toFixed(1)}% grade, aiming uphill`); }
}
const lieS = evalLie(T, start.x, start.z);
for (const p of [0.1, 0.2, 0.3, 0.4, 0.5, 0.6]) {
  const f = previewPutt(T, start, club('PT'), p, yaw, lieS, { fast: true }), e = previewPutt(T, start, club('PT'), p, yaw, lieS);
  console.log(`  power ${(p * 100).toFixed(0).padStart(3)}%: fast rest ${f.dist.toFixed(2).padStart(5)} m (${f.state})   exact rest ${e.dist.toFixed(2).padStart(5)} m (${e.state})   exact path ${e.pts.length} pts`);
}
