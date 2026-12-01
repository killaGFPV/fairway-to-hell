import { generateHole } from '../src/course.js';
import { Terrain, SURF } from '../src/terrain.js';
import { Ball, BALL_R, Colliders } from '../src/physics.js';
import { setVoxelDetail } from '../src/voxel.js';
setVoxelDetail(1);

for (const cell of [0.4, 0.25]) {
  const hole = generateHole(1, 7, cell);
  const t0 = performance.now();
  const T = new Terrain(hole.terrain, { shadows: false });
  const ms = performance.now() - t0;
  const r = Math.max(0.23, cell * 0.75);
  T.carveCup(hole.cup.x, hole.cup.z, 0.55, r);
  const cupCols = T.surf.reduce((n, s) => n + (s === SURF.CUP ? 1 : 0), 0);
  T.dent(20, 30, 3, 1, { surf: SURF.SCORCH });
  T.update(100);
  console.log(`cell ${cell}: terrain ${T.voxelColumns} cols built in ${ms.toFixed(0)}ms, chunks ${T.chunks.length}, cup columns ${cupCols}, visual h ${T.visualHeightAt(0,0).toFixed(3)} vs smooth ${T.heightAt(0,0).toFixed(3)}`);

  // roll a ball slowly toward the cup on the green and see whether it holes out
  const g = hole.green, cup = hole.cup;
  const dx = cup.x - g.x, dz = cup.z - g.z, d = Math.hypot(dx, dz) || 1;
  const sx = cup.x - (dx / d) * 2.5 - 0, sz = cup.z - (dz / d) * 2.5;
  const ball = new Ball();
  ball.place(sx, T.heightAt(sx, sz) + BALL_R, sz);
  ball.launch({ x: (dx / d) * 0.9, y: 0, z: (dz / d) * 0.9, copy() {} } && new (await import('three')).Vector3((cup.x - sx), 0, (cup.z - sz)).normalize().multiplyScalar(1.6), new (await import('three')).Vector3());
  const W = { terrain: T, wind: { x: 0, z: 0 }, colliders: new Colliders(), cup: { x: cup.x, z: cup.z }, enemies: [], obstacles: [], time: 0 };
  const ev = []; let t = 0;
  while (ball.state === 'flight' && t < 15) { ball.update(1 / 60, W, ev); t += 1 / 60; }
  console.log(`   ball radius ${BALL_R}: rolled 2.5m at 1.6 m/s straight at the cup -> state=${ball.state}, ended ${Math.hypot(ball.pos.x - cup.x, ball.pos.z - cup.z).toFixed(2)} m from cup`);
}
