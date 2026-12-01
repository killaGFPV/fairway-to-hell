import * as THREE from 'three';
import { Ball, CLUBS, computeShot, evalLie } from '../src/physics.js';

const flat = {
  heightAt: () => 0,
  normalAt: (x, z, o) => o.set(0, 1, 0),
  surfaceAt: () => 0,
  inBounds: () => true,
  roughness: () => 0,
};
const W = { terrain: flat, wind: { x: 0, z: 0 }, colliders: { near: (x, z, o) => { o.length = 0; return o; } }, cup: null, enemies: null, obstacles: null, time: 0 };
const lie = evalLie(flat, 0, 0);

for (const c of CLUBS) {
  for (const pw of [1, 0.6]) {
    const { vel, spin } = computeShot(c, { power: pw, error: 0, yaw: 0, lie, rng: () => 0.5 });
    const b = new Ball();
    b.place(0, 0.18, 0);
    b.launch(vel, spin);
    let carry = 0, apex = 0, t = 0, firstBounce = false;
    const ev = [];
    while (b.state === 'flight' && t < 60) {
      b.update(1 / 60, W, ev);
      t += 1 / 60;
      apex = Math.max(apex, b.pos.y);
      if (!firstBounce && ev.some((e) => e.t === 'bounce')) { firstBounce = true; carry = b.pos.z; }
    }
    console.log(c.id.padEnd(3), 'p', pw, 'carry', carry.toFixed(1), 'total', b.pos.z.toFixed(1), 'apex', apex.toFixed(1), 'time', t.toFixed(1), 'side', b.pos.x.toFixed(1));
  }
}
