import { generateHole } from '../src/course.js';
import { Terrain, SURF } from '../src/terrain.js';
import { NavGrid } from '../src/navigation.js';
import { Colliders } from '../src/physics.js';
import { mulberry32 } from '../src/util.js';
import { setVoxelDetail } from '../src/voxel.js';
setVoxelDetail(1);
const { PropField } = await import('../src/props.js');
const rng = mulberry32(99);
let shown = 0;
for (const [idx, seed] of [[0, 1], [2, 3], [3, 4], [4, 5], [7, 6], [1, 7]]) {
  const hole = generateHole(idx, seed, 0.8);
  const T = new Terrain(hole.terrain, { shadows: false });
  const colliders = new Colliders(); new PropField({ shadows: false }).populate(hole.props, T, colliders);
  const nav = new NavGrid(T, colliders);
  const { px, pz, NS } = hole.path;
  for (let a = 0; a < 40; a++) {
    const i0 = Math.floor(rng() * NS * 0.8), i1 = Math.min(NS, i0 + 8 + Math.floor(rng() * 90));
    const lat = () => (rng() - 0.5) * 2 * 22;
    const s = { x: px[i0] + lat(), z: pz[i0] + lat() }, g = { x: px[i1] + lat(), z: pz[i1] + lat() };
    if (!T.inBounds(s.x, s.z, 14) || !T.inBounds(g.x, g.z, 14)) continue;
    if (T.surfaceAt(s.x, s.z) === SURF.LAVA || T.surfaceAt(g.x, g.z) === SURF.LAVA) continue;
    if (!nav._free(nav.cellAt(s.x, s.z)) || !nav._free(nav.cellAt(g.x, g.z))) continue;
    const route = nav.findPath(s.x, s.z, g.x, g.z);
    const pts = [s, ...route.pts];
    for (let k = 1; k < pts.length && shown < 8; k++) {
      const A = pts[k - 1], B = pts[k], len = Math.hypot(B.x - A.x, B.z - A.z), n = Math.max(1, Math.ceil(len / 0.25));
      for (let q = 0; q <= n; q++) {
        const x = A.x + (B.x - A.x) * q / n, z = A.z + (B.z - A.z) * q / n;
        if (T.surfaceAt(x, z) === SURF.LAVA) {
          const cell = nav.cellAt(x, z);
          console.log(`hole ${idx + 1}: leg ${k}/${pts.length - 1} (${len.toFixed(1)} m), lava at ${(q / n * 100).toFixed(0)}% along it; nav cell cost there = ${nav.cost[cell]} (centre surface = ${Object.keys(SURF).find((s_) => SURF[s_] === T.surfaceAt(nav.ox + ((cell % nav.nx) + 0.5), nav.oz + (((cell / nav.nx) | 0) + 0.5)))}); leg index ${k === 1 ? 'FIRST' : k === pts.length - 1 ? 'LAST' : 'middle'}`);
          shown++; k = pts.length; break;
        }
      }
    }
  }
}
