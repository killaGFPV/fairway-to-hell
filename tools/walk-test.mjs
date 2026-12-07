// Runs the REAL startWalk/updateWalk from src/main.js on real holes with the real NavGrid, then audits the golfer's actual path.
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { generateHole } from '../src/course.js';
import { Terrain, SURF } from '../src/terrain.js';
import { NavGrid } from '../src/navigation.js';
import { Colliders } from '../src/physics.js';
import { mulberry32, wrapAngle } from '../src/util.js';
import { setVoxelDetail } from '../src/voxel.js';
setVoxelDetail(1);
const { PropField } = await import('../src/props.js');

const src = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
function extract(name) {
  const m = new RegExp(`\\n  ${name}\\(([^)]*)\\) \\{`).exec(src);
  if (!m) throw new Error('method not found: ' + name);
  let i = m.index + m[0].length, depth = 1;
  while (depth > 0 && i < src.length) { const ch = src[i++]; if (ch === '{') depth++; else if (ch === '}') depth--; }
  return src.slice(m.index + 1, i);
}
const WALK_SPEED = Number(/const WALK_SPEED = (\d+)/.exec(src)[1]);
const methods = new Function('THREE', 'wrapAngle', 'WALK_SPEED', 'CLUBS', `return ({\n${['startWalk', 'standTarget', 'updateWalk'].map(extract).join(',\n')}\n});`)(THREE, wrapAngle, WALK_SPEED, [{ id: 'DR' }, { id: '7I' }]);

let fails = 0;
const check = (n, ok, x = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!ok) fails++; };
const rng = mulberry32(2024);

let walks = 0, arrived = 0, clips = 0, lava = 0, beelineClips = 0, worstTime = 0, maxTurn = 0, offRoute = 0, goodSum = 0, goodN = 0, bGoodSum = 0, bGoodN = 0, offsets = 0;
for (const [idx, seed] of [[0, 1], [2, 3], [3, 4], [4, 5], [7, 6]]) {
  const hole = generateHole(idx, seed, 0.8);
  const T = new Terrain(hole.terrain, { shadows: false });
  const colliders = new Colliders();
  new PropField({ shadows: false }).populate(hole.props, T, colliders);
  const nav = new NavGrid(T, colliders);
  const { px, pz, NS } = hole.path;
  const clipsAt = (x, z) => colliders.near(x, z, []).some((c) => c.kind === 'trunk' && Math.hypot(c.x - x, c.z - z) < c.r + 0.35);

  for (let n = 0; n < 24; n++) {
    const i0 = Math.floor(rng() * NS * 0.8), i1 = Math.min(NS, i0 + 8 + Math.floor(rng() * 90));
    const lat = () => (rng() - 0.5) * 2 * 22;
    const from = { x: px[i0] + lat(), z: pz[i0] + lat() }, ball = { x: px[i1] + lat(), z: pz[i1] + lat() };
    if (![from, ball].every((p) => T.inBounds(p.x, p.z, 14) && T.surfaceAt(p.x, p.z) !== SURF.LAVA && nav._free(nav.cellAt(p.x, p.z)))) continue;
    // a minimal Game stand-in around the real methods
    const g = Object.create(methods);
    const arrivedFlag = { v: false };
    Object.assign(g, {
      nav, ball: { pos: { x: ball.x, z: ball.z } }, aimYaw: 0.3, clubIdx: 0, stateT: 0, state: 'aim',
      suggestAim() { return 0.3; }, autoClub() { return 1; },
      golfer: { standDist: 1.0, ballX: 0, root: { position: { x: from.x, y: 0, z: from.z } }, travelYaw: 0, bashing: false, setClub() {}, setFacing(y) { this.facing = y; }, walk() {} },
      ui: { setClub() {}, meterShow() {} }, camera: { setMode() {} }, arc: {}, arcDots: {}, landing: {},
      beginAim() { arrivedFlag.v = true; },
    });
    g.startWalk();
    const stand = g.standTarget(new THREE.Vector3());
    const gp = g.golfer.root.position;
    // before: how would the old straight line have fared?
    const straight = (a, b) => { const L = Math.hypot(b.x - a.x, b.z - a.z), k = Math.max(1, Math.ceil(L / 0.25)); let hit = false, good = 0; for (let q = 0; q <= k; q++) { const x = a.x + (b.x - a.x) * q / k, z = a.z + (b.z - a.z) * q / k; if (clipsAt(x, z) || T.surfaceAt(x, z) === SURF.LAVA) hit = true; const s = T.surfaceAt(x, z); if (s === SURF.FAIRWAY || s === SURF.GREEN || s === SURF.TEE || s === SURF.FRINGE) good++; } return { hit, good: good / (k + 1), k: k + 1 }; };
    const sl = straight(from, stand); if (sl.hit) beelineClips++; bGoodSum += sl.good * sl.k; bGoodN += sl.k;
    // walk it frame by frame
    let t = 0, prevYaw = g.golfer.travelYaw, hit = false, lavaHit = false, good = 0, samples = 0;
    const dt = 1 / 60;
    while (!arrivedFlag.v && t < 40) {
      g.stateT = t;
      g.updateWalk(dt);
      t += dt;
      const x = gp.x, z = gp.z;
      // (the last 1.3 m is the stance itself: a ball can lie right beside a trunk and the golfer then stands against it)
      if (Math.hypot(x - stand.x, z - stand.z) > 1.3 && clipsAt(x, z)) hit = true;
      if (T.surfaceAt(x, z) === SURF.LAVA) lavaHit = true;
      const s = T.surfaceAt(x, z); samples++; if (s === SURF.FAIRWAY || s === SURF.GREEN || s === SURF.TEE || s === SURF.FRINGE) good++;
      maxTurn = Math.max(maxTurn, Math.abs(wrapAngle(g.golfer.travelYaw - prevYaw))); prevYaw = g.golfer.travelYaw;
    }
    walks++;
    if (arrivedFlag.v) arrived++;
    worstTime = Math.max(worstTime, t);
    if (hit) clips++; if (lavaHit) lava++;
    goodSum += good; goodN += samples;
    const endDist = Math.hypot(gp.x - stand.x, gp.z - stand.z);
    if (endDist > 1.0) offRoute++;            // arrived somewhere other than the stance spot
  }
}
console.log(`\n${walks} walks simulated frame-by-frame with the real startWalk/updateWalk:`);
console.log(`  old straight line would have clipped an obstacle or crossed lava: ${beelineClips} (${(100 * beelineClips / walks).toFixed(0)}%)`);
console.log(`  actual walked path: obstacle clips ${clips}, lava ${lava}, did not arrive ${walks - arrived}, ended away from the stance spot ${offRoute}`);
console.log(`  time on groomed turf: straight line ${(100 * bGoodSum / bGoodN).toFixed(0)}% -> walked route ${(100 * goodSum / goodN).toFixed(0)}%  |  slowest walk ${worstTime.toFixed(1)} s  |  sharpest turn in one frame ${maxTurn.toFixed(2)} rad`);
check('every walk reaches the ball\'s stance spot', arrived === walks && offRoute === 0, `${arrived}/${walks}`);
check('the golfer never passes through a tree/tombstone/rock/ruin (0.35 m body, audited per frame)', clips === 0, `${clips} clips`);
check('the golfer never walks into lava', lava === 0);
check('the straight line it replaces really was clipping things', beelineClips > 0, `${beelineClips} of ${walks}`);
check('the walk stays on groomed turf more than the beeline did', goodSum / goodN > bGoodSum / bGoodN);
check('no walk takes longer than ~12 s (long walks speed up)', worstTime < 12, `${worstTime.toFixed(1)} s`);
check('turning is smooth: never a sharp snap in a single frame', maxTurn < 1.0, `${maxTurn.toFixed(2)} rad`);

// bash interrupts the walk and resumes
{
  const hole = generateHole(0, 1, 0.8); const T = new Terrain(hole.terrain, { shadows: false });
  const nav = new NavGrid(T, new Colliders());
  const g = Object.create(methods); const flag = { v: false };
  Object.assign(g, { nav, ball: { pos: { x: 6, z: 60 } }, aimYaw: 0, clubIdx: 0, stateT: 0, suggestAim: () => 0, autoClub: () => 1,
    golfer: { standDist: 1, ballX: 0, root: { position: { x: 0, y: 0, z: 10 } }, travelYaw: 0, bashing: false, setClub() {}, setFacing() {}, walk() {} },
    ui: { setClub() {}, meterShow() {} }, camera: { setMode() {} }, arc: {}, arcDots: {}, landing: {}, beginAim() { flag.v = true; } });
  g.startWalk();
  for (let k = 0; k < 30; k++) g.updateWalk(1 / 60);
  const z0 = g.golfer.root.position.z;
  g.golfer.bashing = true; for (let k = 0; k < 30; k++) g.updateWalk(1 / 60);
  check('while bashing the golfer stands still', g.golfer.root.position.z === z0);
  g.golfer.bashing = false; for (let k = 0; k < 600 && !flag.v; k++) { g.stateT = k / 60; g.updateWalk(1 / 60); }
  check('...then resumes along the same route and arrives', flag.v);
}
console.log(fails ? `\n${fails} FAILED` : '\nall walk checks passed');
process.exit(fails ? 1 : 0);

