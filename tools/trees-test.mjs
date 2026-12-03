// The Blender trees as shipped (public/models/trees.{hi,mid,far}.glb + trees.json): every tree at every level of detail, its colours, its wind
// data, its size on the course, and the colliders the game builds from it.
import * as THREE from 'three';
import { readFileSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { loadTestTrees, modelsDir } from './_assets.mjs';
import { treeGeometry, treeMeta, treesLoaded, TREE_LEVELS } from '../src/treeassets.js';
import { SPECIES } from '../src/flora.js';
import { setVoxelDetail } from '../src/voxel.js';
import { PropField } from '../src/props.js';
import { Colliders } from '../src/physics.js';

setVoxelDetail(1);
let fails = 0;
const check = (n, ok, x = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!ok) fails++; };
const LEAF = 7, WOOD = 4;
const BUDGET = { hi: 6500, mid: 2000, far: 650 };          // quads per tree (blender/trees.py BUDGET)
const median = (a) => { const s = [...a].sort((p, q) => p - q); return s[s.length >> 1]; };

await loadTestTrees();
const meta = treeMeta();
const blender = SPECIES.filter((s) => s !== 'classic');
check('the three levels are loaded and share one metadata file', treesLoaded() && !!meta && TREE_LEVELS.every((l) => meta.levels[l]?.res > 0 && meta.levels[l].origin?.length === 3));
check('levels get coarser with distance', meta.levels.hi.res < meta.levels.mid.res && meta.levels.mid.res < meta.levels.far.res);
check('every species a course can grow has a model (and no others)', blender.every((s) => meta.species[s]) && Object.keys(meta.species).every((s) => blender.includes(s)), Object.keys(meta.species).join());

const hex = (c) => /^#[0-9a-f]{6}$/i.test(c);
for (const sp of blender) {
  const m = meta.species[sp], slots = meta.slots[sp];
  check(`${sp}: lush and dry palettes colour every slot`, ['lush', 'dry'].every((p) => slots.every((s) => hex(m.palettes[p]?.[s]))));
  const quads = {};
  let onGrid = true, inBounds = true, slotsOk = true, triOk = true, leafFlag = true, barkZero = true, rooted = true, kinds = true, seeds = 0;
  for (const level of TREE_LEVELS) {
    const { res, origin } = meta.levels[level];
    quads[level] = [];
    for (let v = 0; v < m.variants; v++) {
      const g = treeGeometry(sp, v, level);
      if (!g) { check(`${sp}_v${v} ${level} exists`, false); continue; }
      const pos = g.attributes.position, vc = g.attributes.vcol.array, vsl = g.attributes.vsl.array, idx = g.index.array;
      quads[level].push(idx.length / 6);
      let leaf = 0, wood = 0, low = false;
      const seen = new Set();
      for (let i = 0; i < pos.count; i++) {
        const p = [pos.getX(i), pos.getY(i), pos.getZ(i)];
        for (let k = 0; k < 3; k++) { const q = (p[k] - origin[k]) / res; if (Math.abs(q - Math.round(q)) > 1e-3) onGrid = false; }
        if (p[1] < -0.1001 || p[1] > 16 || Math.abs(p[0]) > 6.001 || Math.abs(p[2]) > 6.001) inBounds = false;
        if (p[1] < 0.01 && Math.hypot(p[0], p[2]) < m.trunk.r + res) low = true;
        const tex = (vc[i * 4 + 3] >> 2) & 7;
        if (tex === LEAF) { leaf++; if (vsl[i * 4 + 3] !== 255) leafFlag = false; seen.add(vsl[i * 4]); }
        else { if (tex === WOOD) wood++; if (vsl[i * 4] || vsl[i * 4 + 1] || vsl[i * 4 + 2] || vsl[i * 4 + 3]) barkZero = false; }
        if (vc[i * 4] === 255 && vc[i * 4 + 1] === 0 && vc[i * 4 + 2] === 255) slotsOk = false;          // magenta: a slot the palette does not have
      }
      for (let t = 0; t + 2 < idx.length; t += 3) for (let k = 0; k < 3; k++) if (vsl[idx[t] * 4 + k] !== vsl[idx[t + 1] * 4 + k] || vsl[idx[t] * 4 + k] !== vsl[idx[t + 2] * 4 + k]) triOk = false;
      if (!low) rooted = false;
      if (!(leaf > 0 && wood > 0)) kinds = false;
      seeds = Math.max(seeds, seen.size);
    }
  }
  check(`${sp}: two variants at three levels, within the budget and lighter with distance`, TREE_LEVELS.every((l) => quads[l].length === 2 && quads[l].every((q) => q > 100 && q <= BUDGET[l])) && [0, 1].every((v) => quads.hi[v] > quads.mid[v] && quads.mid[v] > quads.far[v]), JSON.stringify(quads));
  check(`${sp}: every vertex is on its level's voxel lattice and inside the 12 x 16 m box`, onGrid && inBounds);
  check(`${sp}: bark and foliage both there, the trunk reaches the ground at the origin, no unpainted voxels`, kinds && rooted && slotsOk);
  check(`${sp}: leaves carry wind data (one motion per voxel, many different seeds), bark none`, leafFlag && barkZero && triOk && seeds > 20, `${seeds} seeds`);
  check(`${sp}: lush and dry really differ, and the geometry is cached`, treeGeometry(sp, 0, 'mid', 'dry') !== treeGeometry(sp, 0, 'mid') && treeGeometry(sp, 0, 'mid') === treeGeometry(sp, 0, 'mid') && treeGeometry(sp, 2, 'mid') === treeGeometry(sp, 0, 'mid'));

  // the measurements the colliders use, against the model itself
  const hi = treeGeometry(sp, 0, 'hi'); hi.computeBoundingBox();
  check(`${sp}: the height in the metadata is the model's, and the trunk collider is a trunk`, Math.abs(hi.boundingBox.max.y - m.height) < 0.01 && m.trunk.r >= 0.25 && m.trunk.r <= 1.2 && m.trunk.h > 1.5 && m.trunk.h < m.height, `${m.height} m tall, trunk ${m.trunk.r} x ${m.trunk.h}`);
  let crownsOk = m.crowns?.length === m.variants;
  const notes = [];
  for (let v = 0; v < (m.crowns || []).length; v++) {
    const g = treeGeometry(sp, v, 'hi'), pos = g.attributes.position, vc = g.attributes.vcol.array, c = m.crowns[v];
    const xs = [], zs = []; let inside = 0, n = 0;
    for (let i = 0; i < pos.count; i++) {
      if (((vc[i * 4 + 3] >> 2) & 7) !== LEAF) continue;
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      xs.push(x); zs.push(z); n++;
      if (((x - c.x) ** 2 + (z - c.z) ** 2) / (c.r * 1.15) ** 2 + ((y - c.y) / (c.ry * 1.15)) ** 2 < 1) inside++;
    }
    const off = Math.hypot(median(xs) - c.x, median(zs) - c.z);
    notes.push(`v${v} ${(inside / n * 100).toFixed(0)}% inside, centre off by ${off.toFixed(2)} m, underside ${(c.y - c.ry).toFixed(1)} m`);
    if (off > 0.6 || inside / n < 0.8 || c.y - c.ry < 0.75 || c.y + c.ry > m.height + 1.5 || c.r < 1.5 || c.r > 7) crownsOk = false;          // (a crown that reached the ground would drag a ball rolling past)
  }
  check(`${sp}: each variant's crown (the leaf-drag spheroid) sits on its foliage, clear of the ground`, crownsOk, notes.join('; '));
}

// ---- on the course: instanced meshes for the three tiers and colliders turned with the tree
const field = new PropField({ shadows: false });
const terrain = { visualHeightAt: () => 2 };
const lean = meta.species.cypress.crowns.reduce((a, c, i) => (Math.hypot(c.x, c.z) > Math.hypot(a.c.x, a.c.z) ? { c, i } : a), { c: { x: 0, z: 0 }, i: 0 });
check('the cypress has a variant whose crown is well off its trunk (it leans)', Math.hypot(lean.c.x, lean.c.z) > 1.5, `variant ${lean.i}: ${Math.hypot(lean.c.x, lean.c.z).toFixed(2)} m`);
let turned = true; const offs = [];
for (const rot of [0, 1.1, Math.PI / 2, 4]) {
  const colliders = new Colliders();
  const p = { type: 'treeLush', species: 'cypress', variant: lean.i, x: 30, z: -12, rot, scale: 1.2 };
  field.populate([p], terrain, colliders);
  const trunk = colliders.all.find((c) => c.kind === 'trunk'), canopy = colliders.all.find((c) => c.kind === 'canopy');
  const hiMesh = field.lod[0].hi, mat = new THREE.Matrix4(); hiMesh.getMatrixAt(0, mat);
  const pos = hiMesh.geometry.attributes.position, vc = hiMesh.geometry.attributes.vcol.array, xs = [], ys = [], zs = [], w = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) if (((vc[i * 4 + 3] >> 2) & 7) === LEAF) { w.fromBufferAttribute(pos, i).applyMatrix4(mat); xs.push(w.x); ys.push(w.y); zs.push(w.z); }
  const off = Math.hypot(median(xs) - canopy.x, median(zs) - canopy.z);
  offs.push(off.toFixed(2));
  if (off > 0.8 || Math.abs(median(ys) - canopy.y) > 1.5 || trunk.x !== 30 || trunk.z !== -12 || !(canopy.ry > 0 && canopy.ry < canopy.r * 3)) turned = false;
  if (field.lod.length !== 1 || field.lod[0].lo.geometry === field.lod[0].hi.geometry || field.lod[0].far.geometry === field.lod[0].lo.geometry) turned = false;
}
check('a planted tree has three tiers, and its crown collider follows the drawn foliage however the tree is turned', turned, `off by ${offs.join(', ')} m`);
{
  const colliders = new Colliders();
  field.populate([{ type: 'treeLush', species: 'classic', variant: 0, x: 0, z: 0, rot: 0, scale: 1 }, { type: 'treeLush', species: 'nope', variant: 1, x: 9, z: 0, rot: 0, scale: 1 }], terrain, colliders);
  check('a classic tree (or an unknown species) is still the game\'s own tree with a round crown', colliders.all.filter((c) => c.kind === 'canopy').every((c) => c.ry === undefined && c.r === 3.3) && colliders.all.length === 4);
}

// ---- what a player downloads
const size = (l) => statSync(`${modelsDir}trees.${l}.glb`).size, gz = (l) => gzipSync(readFileSync(`${modelsDir}trees.${l}.glb`), { level: 6 }).length;
check('a phone (mid + far) downloads well under a megabyte of trees gzipped, a desktop under three', gz('mid') + gz('far') < 1e6 && gz('hi') + gz('mid') + gz('far') < 3e6, `hi ${(size('hi') / 1e6).toFixed(1)} MB (${(gz('hi') / 1e6).toFixed(2)} gz), mid ${(size('mid') / 1e6).toFixed(1)} (${(gz('mid') / 1e6).toFixed(2)}), far ${(size('far') / 1e6).toFixed(1)} (${(gz('far') / 1e6).toFixed(2)})`);

console.log(fails ? `\n${fails} FAILED` : '\nall tree checks passed');
process.exit(fails ? 1 : 0);
