// The flag pin: the ball hits the pole and the cloth (src/physics.js pinCollide), on a flat stub green.
import * as THREE from 'three';
import { Ball, BALL_R, Colliders } from '../src/physics.js';
import { SURF } from '../src/terrain.js';

let fails = 0;
const check = (n, ok, x = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!ok) fails++; };

const terrain = {
  heightAt: () => 0, surfaceAt: () => SURF.GREEN, inBounds: () => true,
  normalAt: (x, z, out) => out.set(0, 1, 0), visualHeightAt: () => 0,
};
function world({ flagAngle = 0, hang = 0, withPin = true } = {}) {
  // the flag object as main.js builds it: origin at the pole top, +x along the cloth; it can yaw with the wind and hang limp (rotation z)
  const flagObj = new THREE.Object3D();
  flagObj.position.set(10, 3.4, 5);
  flagObj.rotation.set(0, flagAngle, hang, 'YXZ');
  flagObj.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(flagObj.matrixWorld).invert();
  const pin = { x: 10, z: 5, y0: 0.5 - 0.5, h: 3.5, r: 0.05, flag: { inv, x0: 0.05, x1: 1.4, y0: -0.9, y1: 0, t: 0.05 } };
  return { terrain, wind: { x: 0, z: 0, speed: 0 }, colliders: new Colliders(), cup: { x: 10, z: 5 }, enemies: null, obstacles: null, time: 0, pin: withPin ? pin : null };
}
// every shot starts 1.5 m short of the pin (z = 3.5, the pin is at z = 5) so drag and gravity barely act before the contact
function fly(W, pos, vel, seconds = 0.4) {
  const b = new Ball(); b.place(pos[0], pos[1], pos[2]); b.launch(new THREE.Vector3(...vel), new THREE.Vector3());
  const events = [], trace = [];
  for (let t = 0; t < seconds && b.state === 'flight'; t += 1 / 120) {
    const ev = b.update(1 / 120, W, []);
    events.push(...ev); trace.push(b.pos.clone());
  }
  return { b, events, trace };
}
const has = (r, t) => r.events.some((e) => e.t === t);
const Z0 = 3.5;

// ---- the pole
{
  const r = fly(world(), [10, 1.8, Z0], [0, 0, 20]);                      // a fast ball at head height, straight at the pole
  check('a fast ball hits the flagstick and is knocked back', has(r, 'pin') && r.b.vel.z < 0 && r.b.pos.z < 5, `now moving ${r.b.vel.z.toFixed(1)} m/s at z ${r.b.pos.z.toFixed(2)}`);
  check('...losing most of its speed (a flexing stick, not a wall)', Math.abs(r.b.vel.z) < 8, `rebound ${Math.abs(r.b.vel.z).toFixed(1)} of 20 m/s`);
  check('...and the ball never ends up inside the pole', r.trace.every((p) => Math.hypot(p.x - 10, p.z - 5) >= 0.05 + BALL_R - 0.01));
}
{
  const r = fly(world(), [10.4, 1.8, Z0], [0, 0, 20]);                    // 40 cm off line: clear of pole (radius 5 cm + ball 9 cm)
  check('a ball that misses the pole by 40 cm is untouched', !has(r, 'pin') && r.b.vel.z > 19, `still ${r.b.vel.z.toFixed(1)} m/s`);
}
{
  const r = fly(world(), [10.13, 1.8, Z0], [0, 0, 20]);                   // just inside the contact radius (0.14)
  check('a ball that clips the edge of the pole is deflected sideways, not stopped', has(r, 'pin') && r.b.vel.x > 0.5 && r.b.vel.z > 5, `sideways ${r.b.vel.x.toFixed(2)}, forward ${r.b.vel.z.toFixed(1)} m/s`);
}
{
  const r = fly(world(), [10, 4.4, Z0], [0, 0, 20]);
  check('a ball above the top of the pole flies over it', !has(r, 'pin') && r.b.vel.z > 19);
}
{
  const r = fly(world({ withPin: false }), [10, 1.8, Z0], [0, 0, 20]);
  check('control: with no pin in the world the same ball sails straight through', !has(r, 'pin') && r.b.pos.z > 8);
}
{
  // low and slow at the pin: the cup takes it (capture radius 0.275 is outside the pole)
  const r = fly(world(), [10, 0.25, 3.4], [0, 0, 3.5], 2);
  check('a slow low ball at the flagstick drops into the cup', r.b.state === 'holed', r.b.state);
}
{
  // a fast ball along the ground is too quick for the cup: it cracks the stick and is knocked back (it may then trickle in)
  const r = fly(world(), [10, 0.15, 2.5], [0, 0, 14], 1);
  const first = r.events.find((e) => e.t === 'pin' || e.t === 'holed');
  check('a fast ball along the ground hits the stick first, not the cup', first && first.t === 'pin', first ? first.t : 'no event');
  check('...and never gets past it', r.trace.every((p) => p.z < 5.0));
}
{
  // a gentle lob into the stick high up falls beside it or in the cup, never through it
  const r = fly(world(), [10, 1.5, 2.5], [0, 0.5, 6], 3);
  check('a gentle shot into the stick falls beside it or in the cup (never passes through)', r.trace.every((p) => !(p.z > 5.2 && Math.abs(p.x - 10) < 0.05 && p.y > 0.3 && p.y < 3.4)) && (r.b.state === 'holed' || r.b.pos.z < 5.2));
}

// ---- the cloth (flag space: origin at the pole top (y 3.4), cloth 0.05..1.4 m along +x, 0.9 m below the top, ~5 cm thick)
{
  // flag streaming along +x: a ball crossing the cloth's plane at x = 10.6, y = 3.0
  const r = fly(world(), [10.6, 3.0, Z0], [0, 0, 18]);
  check('a ball that flies through the flag cloth is slowed to about half', has(r, 'flag') && r.b.vel.z > 7 && r.b.vel.z < 11, `${r.b.vel.z.toFixed(1)} of 18 m/s`);
  check('...only once per pass (not re-slowed every step inside the cloth)', r.events.filter((e) => e.t === 'flag').length === 1);
}
{
  const r = fly(world(), [10.6, 1.9, Z0], [0, 0, 18], 0.3);              // below the cloth (cloth spans y 2.5..3.4)
  check('a ball passing below the cloth is not touched', !has(r, 'flag') && r.b.vel.z > 17);
  const r2 = fly(world(), [10.6, 4.2, Z0], [0, 0, 18], 0.3);
  check('...or above it', !has(r2, 'flag') && r2.b.vel.z > 17);
  const r3 = fly(world(), [11.6, 3.0, Z0], [0, 0, 18], 0.3);              // beyond the cloth's 1.4 m tail
  check('...or beyond its tattered end', !has(r3, 'flag') && r3.b.vel.z > 17);
}
{
  // the flag streams the other way (yawed 90 degrees): the cloth now lies along +z from the pole
  const r = fly(world({ flagAngle: -Math.PI / 2 }), [8.5, 3.0, 5.7], [18, 0, 0], 0.3);
  check('the cloth follows the wind: a yawed flag blocks a ball crossing it sideways', has(r, 'flag'));
  const r2 = fly(world({ flagAngle: -Math.PI / 2 }), [10.6, 3.0, Z0], [0, 0, 18], 0.3);
  check('...and no longer the spot where it used to be', !has(r2, 'flag'));
}
{
  // a limp flag hangs down the pole (rotation about z swings the cloth below the top, about 0.9 m wide toward -x)
  const hit = fly(world({ hang: -1.45 }), [9.6, 2.4, Z0], [0, 0, 18], 0.3);
  const above = fly(world({ hang: -1.45 }), [9.6, 3.8, Z0], [0, 0, 18], 0.3);
  const aside = fly(world({ hang: -1.45 }), [10.8, 2.4, Z0], [0, 0, 18], 0.3);
  check('a limp flag hangs down the pole: hit at hanging height, missed above it and off to the side', has(hit, 'flag') && !has(above, 'flag') && !has(aside, 'flag'));
}
{
  // ground-level putts roll into the cup, they are not stopped by the pole standing in it
  const b = new Ball(); b.place(10, 0.09, 1); b.launch(new THREE.Vector3(0, 0, 2.2), new THREE.Vector3());
  const W = world(); let t = 0;
  while (b.state === 'flight' && t < 4) { b.update(1 / 120, W, []); t += 1 / 120; }
  check('a normal putt still drops (the pole does not block the cup)', b.state === 'holed', b.state);
}

console.log(fails ? `\n${fails} FAILED` : '\nall flag-pin checks passed');
process.exit(fails ? 1 : 0);