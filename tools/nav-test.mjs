import { generateHole } from '../src/course.js';
import { Terrain, SURF } from '../src/terrain.js';
import { NavGrid } from '../src/navigation.js';
import { Colliders } from '../src/physics.js';
import { mulberry32 } from '../src/util.js';
import { setVoxelDetail } from '../src/voxel.js';
setVoxelDetail(1);
const { PropField } = await import('../src/props.js');

let fails = 0;
const check = (n, ok, x = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!ok) fails++; };

const GOOD = new Set([SURF.FAIRWAY, SURF.GREEN, SURF.TEE, SURF.FRINGE]);
const BODY_CLEAR = 0.35;                         // the golfer's own radius: independent of the grid's extra margin
let pairs = 0, beelineHits = 0, routeHits = 0, lavaRoute = 0, lavaBeeline = 0, noRoute = 0;
let goodRoute = 0, goodBeeline = 0, samplesRoute = 0, samplesBeeline = 0, ratioSum = 0, tms = 0, worstMs = 0;

/** independent check: min clearance of a polyline to trunk colliders + any lava, sampled every 0.25 m */
function audit(T, colliders, pts) {
  let hit = false, lava = false, good = 0, n = 0;
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1], b = pts[k], len = Math.hypot(b.x - a.x, b.z - a.z), steps = Math.max(1, Math.ceil(len / 0.25));
    for (let s = 0; s <= steps; s++) {
      const x = a.x + (b.x - a.x) * (s / steps), z = a.z + (b.z - a.z) * (s / steps);
      const surf = T.surfaceAt(x, z);
      if (surf === SURF.LAVA) lava = true;
      if (GOOD.has(surf)) good++; n++;
      for (const c of colliders.near(x, z, [])) if (c.kind === 'trunk' && Math.hypot(c.x - x, c.z - z) < c.r + BODY_CLEAR) { hit = true; }
    }
  }
  return { hit, lava, good, n };
}
// Colliders.near returns a 3x3-cell neighbourhood (8 m cells): fine for r < 8
const rng = mulberry32(99);

for (const [idx, seed] of [[0, 1], [2, 3], [3, 4], [4, 5], [7, 6], [1, 7]]) {
  const hole = generateHole(idx, seed, 0.8);
  const T = new Terrain(hole.terrain, { shadows: false });
  const colliders = new Colliders();
  const pf = new PropField({ shadows: false });
  pf.populate(hole.props, T, colliders);
  let t0 = performance.now();
  const nav = new NavGrid(T, colliders);
  const buildMs = performance.now() - t0;
  const { px, pz, NS } = hole.path;
  let holePairs = 0;
  // walks between "ball positions": along the hole, with lateral scatter into rough/trees (where the old straight line hurt)
  for (let a = 0; a < 40; a++) {
    const i0 = Math.floor(rng() * NS * 0.8), i1 = Math.min(NS, i0 + 8 + Math.floor(rng() * 90));
    const lat = () => (rng() - 0.5) * 2 * 22;
    const s = { x: px[i0] + lat(), z: pz[i0] + lat() }, g = { x: px[i1] + lat(), z: pz[i1] + lat() };
    if (!T.inBounds(s.x, s.z, 14) || !T.inBounds(g.x, g.z, 14)) continue;
    if (T.surfaceAt(s.x, s.z) === SURF.LAVA || T.surfaceAt(g.x, g.z) === SURF.LAVA) continue;
    if (!nav._free(nav.cellAt(s.x, s.z)) || !nav._free(nav.cellAt(g.x, g.z))) continue;       // start/goal themselves must be legal
    t0 = performance.now();
    const route = nav.findPath(s.x, s.z, g.x, g.z);
    const ms = performance.now() - t0; tms += ms; worstMs = Math.max(worstMs, ms);
    pairs++; holePairs++;
    if (!route) { noRoute++; continue; }
    const direct = audit(T, colliders, [s, g]);
    const walked = audit(T, colliders, [s, ...route.pts]);
    if (direct.hit) beelineHits++;
    if (walked.hit) routeHits++;
    if (direct.lava) lavaBeeline++;
    if (walked.lava) lavaRoute++;
    goodBeeline += direct.good; samplesBeeline += direct.n; goodRoute += walked.good; samplesRoute += walked.n;
    ratioSum += route.length / Math.max(1, Math.hypot(g.x - s.x, g.z - s.z));
  }
  console.log(`  hole ${idx + 1} (${hole.layout}, ${hole.props.length} props): grid ${nav.nx}x${nav.nz} built in ${buildMs.toFixed(0)} ms, ${holePairs} walks`);
}
console.log(`\n${pairs} walks between random ball positions:`);
console.log(`  straight line clips an obstacle: ${beelineHits} (${(100 * beelineHits / pairs).toFixed(0)}%), crosses lava: ${lavaBeeline}`);
console.log(`  routed walk  clips an obstacle: ${routeHits}, crosses lava: ${lavaRoute}, no route found: ${noRoute}`);
console.log(`  time on groomed turf: straight ${(100 * goodBeeline / samplesBeeline).toFixed(0)}% -> route ${(100 * goodRoute / samplesRoute).toFixed(0)}%   |  route is ${(ratioSum / (pairs - noRoute)).toFixed(2)}x the straight distance`);
console.log(`  pathfinding cost: avg ${(tms / pairs).toFixed(1)} ms, worst ${worstMs.toFixed(1)} ms per walk`);
check('the old straight line really did clip things (so this fix matters)', beelineHits > pairs * 0.10, `${beelineHits}/${pairs}`);
check('routed walks never clip a trunk/tombstone/rock/ruin (independent audit, 0.35 m body)', routeHits === 0, `${routeHits} clips`);
check('routed walks never cross lava', lavaRoute === 0);
check('a route exists for (almost) every walk', noRoute <= pairs * 0.02, `${noRoute} without`);
check('the route spends more of the walk on groomed turf than the straight line', goodRoute / samplesRoute > goodBeeline / samplesBeeline);
check('the detour is modest (average < 1.6x the straight distance)', ratioSum / (pairs - noRoute) < 1.6);
check('a single walk costs well under a frame budget (avg < 12 ms)', tms / pairs < 12, `worst ${worstMs.toFixed(0)} ms`);

// dynamic obstacles (mini-putt) get walked around too
{
  const hole = generateHole(1, 2, 0.8);
  const T = new Terrain(hole.terrain, { shadows: false });
  const colliders = new Colliders();
  const nav = new NavGrid(T, colliders);
  const g = hole.green;
  const s = { x: g.x - 9, z: g.z - 9 }, e = { x: g.x + 9, z: g.z + 9 };
  const wall = { x: g.x, z: g.z, hx: 5, kind: 'Tombstone Wall' };
  const before = nav.findPath(s.x, s.z, e.x, e.z);
  nav.setDynamic([wall, { x: g.x + 3, z: g.z + 3, r: 0.4, kind: 'Hellfire Bumper' }]);
  const after = nav.findPath(s.x, s.z, e.x, e.z);
  const clips = (pts) => { for (let k = 1; k < pts.length; k++) { const a = pts[k - 1], b = pts[k]; for (let f = 0; f <= 20; f++) { const x = a.x + (b.x - a.x) * f / 20, z = a.z + (b.z - a.z) * f / 20; if (Math.hypot(x - wall.x, z - wall.z) < 5) return true; } } return false; };
  check('mini-putt obstacles: the route bends around a big wall on the green', after && before && after.length > before.length && !clips([s, ...after.pts]) || (after && !clips([s, ...after.pts])), `${before?.length.toFixed(1)} -> ${after?.length.toFixed(1)} m`);
  nav.setDynamic([]);
  const cleared = nav.findPath(s.x, s.z, e.x, e.z);
  check('...and goes straight again once they are cleared', cleared && Math.abs(cleared.length - before.length) < 1);
}
// start or goal inside an obstacle: still returns a usable route
{
  const hole = generateHole(0, 1, 0.8);
  const T = new Terrain(hole.terrain, { shadows: false });
  const colliders = new Colliders(); colliders.add({ kind: 'trunk', x: 0, z: 40, y: 0, h: 6, r: 1 });
  const nav = new NavGrid(T, colliders);
  const r = nav.findPath(0, 30, 0, 40.2);          // goal is inside the trunk's blocked disc
  check('goal inside an obstacle: routes to the nearest free spot instead of failing', !!r && r.pts.length > 0);
}
console.log(fails ? `\n${fails} FAILED` : '\nall navigation checks passed');
process.exit(fails ? 1 : 0);

