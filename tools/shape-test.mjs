import { Ball, CLUBS, SHAPES, shapesFor, computeShot, evalLie } from '../src/physics.js';
const flat = { heightAt: () => 0, normalAt: (x, z, o) => o.set(0, 1, 0), surfaceAt: () => 0, inBounds: () => true, roughness: () => 0 };
const lie = evalLie(flat, 0, 0);
const W = { terrain: flat, wind: { x: 0, z: 0 }, colliders: { near: (x, z, o) => { o.length = 0; return o; } }, cup: null, enemies: null, obstacles: null, time: 0 };
for (const id of ['DR', '7I', 'PW', 'SW']) {
  const club = CLUBS.find((c) => c.id === id);
  console.log(`\n${club.name}`);
  for (const sh of shapesFor(club)) {
    const { vel, spin } = computeShot(club, { power: 1, error: 0, yaw: 0, lie, shape: sh, rng: () => 0.5 });
    const b = new Ball(); b.place(0, 0.09, 0); b.launch(vel, spin);
    const ev = []; let t = 0, carry = null, apex = 0, land = 0;
    while (b.state === 'flight' && t < 30) {
      b.update(1 / 60, W, ev); t += 1 / 60; apex = Math.max(apex, b.pos.y);
      if (!carry && ev.some((e) => e.t === 'bounce')) { carry = { x: b.pos.x, z: b.pos.z }; land = Math.atan2(-b.vel.y, Math.hypot(b.vel.x, b.vel.z)) * 57.3; }
    }
    console.log(`  ${SHAPES[sh].name.padEnd(8)} carry ${carry.z.toFixed(0).padStart(4)} m  apex ${apex.toFixed(0).padStart(3)} m  roll ${(b.pos.z - carry.z).toFixed(0).padStart(3)} m  curve ${carry.x.toFixed(0).padStart(4)} m  land angle ${land.toFixed(0)}°`);
  }
}
