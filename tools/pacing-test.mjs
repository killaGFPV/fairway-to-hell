import * as THREE from 'three';
import { difficultyFor, spawnParams, FULL_DIFFICULTY_HOLE } from '../src/difficulty.js';
import { EnemySystem, ENEMY_TYPES } from '../src/enemies.js';
import { loadTestAssets } from './_assets.mjs';
await loadTestAssets(1, ['zombie', 'brute', 'crawler', 'hound', 'wraith']);
import { makeVoxelMaterial } from '../src/voxel.js';
import { mulberry32 } from '../src/util.js';

let fails = 0;
const check = (n, ok, x = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!ok) fails++; };

// ---------------- the curve ----------------
console.log('Difficulty curve (18-hole scale)');
check('hole 1 is the gentlest: difficulty 0', difficultyFor(0) === 0);
check('hole 18 is maximum: difficulty 1', difficultyFor(17) === 1 && FULL_DIFFICULTY_HOLE === 18);
check('beyond hole 18 stays at maximum', difficultyFor(18) === 1 && difficultyFor(40) === 1);
check('rises steadily with every hole', Array.from({ length: 17 }, (_, i) => difficultyFor(i + 1) > difficultyFor(i)).every(Boolean));
check('a 9-hole round ends at about half difficulty (hole 9)', Math.abs(difficultyFor(8) - 8 / 17) < 1e-9);
const e1 = spawnParams(0), e18 = spawnParams(1), e9 = spawnParams(difficultyFor(8));
console.log(`   hole 1 : a creature every ~${e1.interval.toFixed(0)} s, max ${e1.maxAlive} alive, first after ${e1.firstDelay.toFixed(0)} s`);
console.log(`   hole 9 : a creature every ~${e9.interval.toFixed(0)} s, max ${e9.maxAlive} alive, first after ${e9.firstDelay.toFixed(0)} s`);
console.log(`   hole 18: a creature every ~${e18.interval.toFixed(1)} s, max ${e18.maxAlive} alive, first after ${e18.firstDelay.toFixed(0)} s`);
check('early holes spawn far less often than the old code (old hole 1: every 7-13 s, cap 5)', e1.interval > 18 && e1.maxAlive <= 2);
check('hole 18 is at least as hard as the old maximum (old: every ~6 s, cap 17)', e18.interval <= 6.5 && e18.maxAlive >= 17);
const dens = spawnParams(0.5, 1.6), calm = spawnParams(0.5, 0.5), norm = spawnParams(0.5, 1);
check('course creature density still scales it (Hellish faster/more, Calm slower/fewer)', dens.interval < norm.interval && norm.interval < calm.interval && dens.maxAlive > norm.maxAlive && norm.maxAlive > calm.maxAlive);
const unlock = Object.entries(ENEMY_TYPES).map(([k, t]) => [k, t.minDiff]).sort((a, b) => a[1] - b[1]);
console.log('   unlocks by hole: ' + unlock.map(([k, m]) => `${k} @ hole ${Math.ceil(m * 17) + 1}`).join(' · '));
check('hole 1 can only spawn shamblers', unlock.filter(([, m]) => m <= difficultyFor(0)).map(([k]) => k).join() === 'shambler');
check('every type is available by hole 18', unlock.every(([, m]) => m <= difficultyFor(17)));

// ---------------- the real EnemySystem over time ----------------
console.log('\nSimulated 4 minutes per hole with the real EnemySystem (a bot clubs one creature every 8 s)');
const realRandom = Math.random;
function simulate(holeIndex, rate = 1, seconds = 240, seed = 1234 + holeIndex * 7 + Math.round(rate * 10)) {
  Math.random = mulberry32(seed);
  const scene = { add() {}, remove() {} };
  const mat = makeVoxelMaterial();
  const fx = { dirtBurst() {}, blood() {} };
  const es = new EnemySystem(scene, mat, fx);
  es.rate = rate;
  const T = { heightAt: () => 0, visualHeightAt: () => 0, inBounds: () => true, surfaceAt: () => 0 };
  const player = { x: 0, y: 0, z: 0 };
  const spawns = [], types = new Set();
  es.onSpawn = (e) => { spawns.push(t); types.add(e.type); };
  es.resetSpawnTimer(holeIndex);
  let t = 0, peak = 0, nextKill = 8;
  const dt = 1 / 30;
  for (; t < seconds; t += dt) {
    es.update(dt, player, T, t, holeIndex, true);
    peak = Math.max(peak, es.aliveCount);
    if (t >= nextKill) { const e = es.nearest(0, 0); if (e) es.damage(e, 9999); nextKill += 8; }
  }
  Math.random = realRandom;
  return { spawns, types, peak, first: spawns[0] ?? Infinity, in60: spawns.filter((s) => s <= 60).length };
}
const holes = [0, 3, 6, 9, 12, 15, 17];
const res = holes.map((h) => ({ h, ...simulate(h) }));
console.log('   hole  first spawn  spawns in 60 s  spawns in 4 min  peak alive  types seen');
for (const r of res) console.log(`   ${String(r.h + 1).padStart(4)}  ${(r.first).toFixed(0).padStart(8)} s  ${String(r.in60).padStart(10)}  ${String(r.spawns.length).padStart(14)}  ${String(r.peak).padStart(10)}   ${[...r.types].join(', ')}`);
const mono = (key) => res.every((r, i) => i === 0 || key(r) >= key(res[i - 1]));
check('spawn count over 4 minutes never decreases hole after hole', mono((r) => r.spawns.length));
check('the first creature arrives sooner and sooner', res.every((r, i) => i === 0 || r.first <= res[i - 1].first + 4));
check('hole 1: at most 2 alive at once and only shamblers', res[0].peak <= 2 && [...res[0].types].every((k) => k === 'shambler'));
check('hole 1: a gentle opening (first creature after 20 s or more, <= 3 in the first minute)', res[0].first >= 20 && res[0].in60 <= 3, `first ${res[0].first.toFixed(0)} s, ${res[0].in60} in 60 s`);
check('hole 18 spawns at least 3x as many as hole 1', res[res.length - 1].spawns.length >= 3 * res[0].spawns.length, `${res[res.length - 1].spawns.length} vs ${res[0].spawns.length}`);
check('hole 18 brings the full cast (all 5 types)', res[res.length - 1].types.size === 5, [...res[res.length - 1].types].join());
check('hole 18 can have many alive at once', res[res.length - 1].peak >= 6);
const calmRun = simulate(8, 0.5), hellRun = simulate(8, 1.6), normRun = simulate(8, 1);
check('Calm < Normal < Hellish creature density on the same hole', calmRun.spawns.length < normRun.spawns.length && normRun.spawns.length < hellRun.spawns.length, `${calmRun.spawns.length} / ${normRun.spawns.length} / ${hellRun.spawns.length}`);
const h18 = simulate(17, 1, 240, 555), h40 = simulate(40, 1, 240, 555);       // same random stream, different hole numbers
check('anything past hole 18 behaves exactly like hole 18 (maximum, no further ramp)', h18.spawns.length === h40.spawns.length && h18.spawns.every((s, i) => s === h40.spawns[i]), ` vs `);

console.log(fails ? `\n${fails} FAILED` : '\nall pacing checks passed');
process.exit(fails ? 1 : 0);
