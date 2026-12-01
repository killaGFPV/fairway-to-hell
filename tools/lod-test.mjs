import { generateHole } from '../src/course.js';
import { Terrain, SURF } from '../src/terrain.js';
import { setVoxelDetail } from '../src/voxel.js';
setVoxelDetail(2);
const tris = (g) => g.index.count / 3;
let fails = 0;
const check = (n, ok, x = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!ok) fails++; };

const cell = 0.175;
const hole = generateHole(2, 3, cell);            // par 5, ~3.4M columns
let t0 = performance.now();
const T = new Terrain(hole.terrain, { shadows: true, focus: { x: 0, z: 0 } });
console.log(`Ultra par 5: ${(T.voxelColumns / 1e6).toFixed(2)}M columns, initial build ${(performance.now() - t0).toFixed(0)} ms (was ~2756 ms with every chunk at full detail)`);

// 1) geometry validity at every level
let bad = 0, levelTris = [0, 0, 0, 0], levelCount = [0, 0, 0, 0];
for (const ch of T.chunks) {
  const g = ch.meshes[ch.level].geometry;
  levelCount[ch.level]++; levelTris[ch.level] += tris(g);
  const pos = g.attributes.position.array, idx = g.index.array, n = g.attributes.position.count;
  for (let i = 0; i < pos.length; i += 97) if (!Number.isFinite(pos[i])) { bad++; break; }
  for (let i = 0; i < idx.length; i += 53) if (idx[i] >= n) { bad++; break; }
}
check('initial geometry finite and indices in range', bad === 0);
console.log('  chunks per level  ', levelCount.join(' / '), ' | triangles per level (M)', levelTris.map((x) => (x / 1e6).toFixed(2)).join(' / '), ' | total', (levelTris.reduce((a, b) => a + b, 0) / 1e6).toFixed(2) + 'M (was 15.38M)');

// 2) force each level on one chunk and validate + compare cost
const mid = T.chunks[Math.floor(T.chunks.length / 2)];
for (let l = 0; l < 4; l++) {
  const t = performance.now();
  T.buildChunk(mid.ci, mid.cj, l);
  const g = mid.meshes[l].geometry;
  const finite = Array.from(g.attributes.position.array.slice(0, 600)).every(Number.isFinite);
  check(`level ${l} builds: ${tris(g)} tris, ${(performance.now() - t).toFixed(1)} ms`, finite && g.index.array.every((v) => v < g.attributes.position.count));
}

// 3) what a real camera sees. Perspective: ~100 deg wedge looking along +path; compare "no LOD" vs LOD.
const seen = (fx, fz, dirx, dirz, R) => {
  T.updateLOD(fx, fz, R, 1);
  for (let k = 0; k < 400 && T.lodQueue.size; k++) T.update(50);          // let queued builds finish
  T.updateLOD(fx, fz, R, 1);
  let withLod = 0, flat = 0, n = 0;
  for (const ch of T.chunks) {
    const dx = ch.x - fx, dz = ch.z - fz, d = Math.hypot(dx, dz);
    if (d > R) continue;
    const cosA = (dx * dirx + dz * dirz) / (d || 1);
    if (cosA < Math.cos(0.95) && d > 20) continue;                          // outside ~109 deg wedge
    n++;
    if (ch.meshes[0]) flat += tris(ch.meshes[0].geometry);
    withLod += tris(ch.meshes[ch.level].geometry);
  }
  return { n, withLod, levels: T.chunks.filter((c) => !c.culled).reduce((a, c) => { a[c.level]++; return a; }, [0, 0, 0, 0]) };
};
const g = hole.green, L = Math.hypot(g.x, g.z), dx = g.x / L, dz = g.z / L;
for (const [name, fx, fz] of [['tee box', 0, 0], ['mid-fairway', g.x * 0.5, g.z * 0.5], ['approach', g.x * 0.85, g.z * 0.85]]) {
  const r = seen(fx, fz, dx, dz, 380);
  console.log(`  view from ${name.padEnd(12)}: ${r.n} chunks in view wedge, ${(r.withLod / 1e6).toFixed(2)}M tris drawn  | levels live ${r.levels.join('/')}`);
}

// 4) deformation: crater near the camera must rebuild the on-screen level and mark others stale, without crashing
T.updateLOD(0, 30, 380, 1); for (let k = 0; k < 300 && T.lodQueue.size; k++) T.update(50);
const cx = 0, cz = 30;                                  // a fairway spot (craters skip lava by design)
const before = T.heightAt(cx, cz);
T.dent(cx, cz, 3, 1.2, { surf: SURF.SCORCH });
const dirty = T.dirty.size;
for (let k = 0; k < 100 && T.dirty.size; k++) T.update(20);       // time-sliced: needs a few calls
check('crater lowers terrain and queues chunk rebuilds', T.heightAt(cx, cz) < before - 0.5 && dirty > 0 && T.dirty.size === 0, `${dirty} chunks rebuilt`);
const chd = T.chunks[T.col(cx, cz) ? 0 : 0];
const owner = T.chunks.find((c) => Math.abs(c.x - cx) < 6 && Math.abs(c.z - cz) < 6);
check('other levels of that chunk are marked stale (rebuilt lazily)', owner.stale.some((s) => s) || owner.meshes.filter(Boolean).length === 1);

// 5) camera sweeping down the fairway: per-frame work stays within the time slice
let worst = 0, total = 0, frames = 0;
for (let s = 0; s <= 1; s += 0.004) {
  T.updateLOD(g.x * s, g.z * s, 380, 1);
  const t = performance.now(); T.update(3); const dt = performance.now() - t;
  worst = Math.max(worst, dt); total += dt; frames++;
}
console.log(`  sweep tee->green ${frames} frames: avg ${(total / frames).toFixed(2)} ms/frame, worst ${worst.toFixed(1)} ms in chunk work (budget 3 ms)`);
check('worst frame of chunk work stays small (one full-detail build max)', worst < 8, worst.toFixed(1) + ' ms');
console.log(fails ? `\n${fails} FAILED` : '\nall terrain LOD checks passed');
process.exit(fails ? 1 : 0);
