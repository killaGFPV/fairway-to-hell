import { generateHole, PARS } from '../src/course.js';

const cell = Number(process.argv[2] || 0.25);
const seeds = [1, 2, 3, 4, 5, 6];
const counts = {};
let worst = 0;
for (const seed of seeds) {
  const row = [];
  for (let i = 0; i < 9; i++) {
    const t0 = performance.now();
    const h = generateHole(i, seed, cell);
    const ms = performance.now() - t0;
    worst = Math.max(worst, h.terrain.nx * h.terrain.nz);
    counts[h.layout] = (counts[h.layout] || 0) + 1;
    const dx = h.green.x, dz = h.green.z;
    row.push(`${i + 1}:${h.layout} p${h.par} L${h.length.toFixed(0)} g(${dx.toFixed(0)},${dz.toFixed(0)}) ${(h.terrain.nx * h.terrain.nz / 1000).toFixed(0)}k ${ms.toFixed(0)}ms lava${h.ponds.length} bk${h.bunkers.length} props${h.props.length}`);
  }
  console.log(`seed ${seed}\n  ` + row.join('\n  '));
}
console.log(counts, 'max columns', worst);
