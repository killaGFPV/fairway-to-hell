import * as THREE from 'three';
import { CLUBS, evalLie, previewShot } from '../src/physics.js';
const flat = { heightAt: () => 0, normalAt: (x, z, o) => o.set(0, 1, 0), surfaceAt: () => 0, inBounds: () => true, roughness: () => 0 };
const from = new THREE.Vector3(0, 0.09, 0), lie = evalLie(flat, 0, 0);
const club = CLUBS.find((c) => c.id === '5I');
console.log('5-iron carry (m) by power and wind along the shot line:');
for (const p of [0.6, 0.8, 0.86, 1.0]) {
  const row = [[-9, 'headwind 9'], [0, 'calm'], [9, 'tailwind 9']].map(([w, n]) => {
    const r = previewShot(flat, { x: 0, z: w }, from, club, p, 0, lie, {}, 'normal'), l = r.landed;
    return `${n}: ${Math.hypot(l.x, l.z).toFixed(1).padStart(6)} (apex ${r.apex.toFixed(0)})`;
  });
  console.log(`  power ${(p * 100).toFixed(0).padStart(3)}%  ${row.join('   ')}`);
}
