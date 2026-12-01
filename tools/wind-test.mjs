import { Ball, CLUBS, computeShot, evalLie } from '../src/physics.js';
const flat = { heightAt: () => 0, normalAt: (x, z, o) => o.set(0, 1, 0), surfaceAt: () => 0, inBounds: () => true, roughness: () => 0 };
const lie = evalLie(flat, 0, 0);
const club = CLUBS[0];
console.log('Driver, full power, shot toward +Z. Landing point (carry) per wind:');
for (const [name, wx, wz] of [['calm', 0, 0], ['crosswind  8 m/s', 8, 0], ['crosswind 14 m/s', 14, 0], ['headwind   8 m/s', 0, -8], ['tailwind   8 m/s', 0, 8], ['gale head 18 m/s', 0, -18]]) {
  const W = { terrain: flat, wind: { x: wx, z: wz }, colliders: { near: (x, z, o) => { o.length = 0; return o; } }, cup: null, enemies: null, obstacles: null, time: 0 };
  const { vel, spin } = computeShot(club, { power: 1, error: 0, yaw: 0, lie, rng: () => 0.5 });
  const b = new Ball(); b.place(0, 0.09, 0); b.launch(vel, spin);
  const ev = []; let t = 0, carry = null;
  while (b.state === 'flight' && t < 30) { b.update(1 / 60, W, ev); t += 1 / 60; if (!carry && ev.some((e) => e.t === 'bounce')) carry = { x: b.pos.x, z: b.pos.z }; }
  console.log(`  ${name.padEnd(18)} carry z=${carry.z.toFixed(1).padStart(6)} m, drift x=${carry.x.toFixed(1).padStart(6)} m`);
}
