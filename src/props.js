import * as THREE from 'three';
import { VoxelModel, jitter, makeVoxelMaterial, TEX, detail } from './voxel.js';
import { mulberry32 } from './util.js';
import { treeGeometry, treeMeta } from './treeassets.js';

const SPECIES_SCALE = 0.85;          // the Blender trees are modelled life-size; scaled down a little so a big gum or fig does not tower over the course
const SZ = { tree: 0.35, tomb: 0.2, spike: 0.3, ruin: 0.4, cart: 0.2, bones: 0.12, torch: 0.2, pin: 0.1 };

// ---- model recipes --------------------------------------------------------------------------
function lushTree(seed, sub) {
  const rng = mulberry32(seed);
  const m = new VoxelModel();
  m.defTex = TEX.WOOD;
  const bark = [0x7a5535, 0x8a6240, 0x6a4a2e];
  for (let y = 0; y < 15; y++) {
    const r = y < 3 ? 2 : 1;
    for (let x = -r; x <= r; x++) for (let z = -r; z <= r; z++) {
      if (r === 2 && Math.abs(x) + Math.abs(z) > 3) continue;
      m.set(x, y, z, jitter(bark[(x + z + y) & 1 ? 0 : 1], 0.12, rng));
    }
  }
  m.defTex = TEX.LEAF;
  const greens = [0x46b43c, 0x5acb48, 0x3a9f3a, 0x76dc58, 0x4cbf4a];
  const autumn = seed % 4 === 0;
  const blob = (cx, cy, cz, rx, ry, rz) => {
    m.ellipsoid(cx, cy, cz, rx, ry, rz, (x, y, z) => {
      const k = (x * 7 + y * 13 + z * 5) & 3;
      const c = autumn && rng() < 0.4 ? 0xd9552a : greens[(k + Math.floor(rng() * 2)) % greens.length];
      return jitter(c, 0.1, rng);
    }, 0, rng, 0.5);
  };
  blob(0, 19, 0, 8, 6, 8);
  blob(-5, 16, 2, 5, 4, 5);
  blob(5, 16, -2, 5, 4, 5);
  blob(1, 24, 1, 5, 3, 5);
  // a few unnatural glowing fruit
  for (let i = 0; i < 6; i++) {
    const a = rng() * 6.28, rr = 6 + rng() * 2;
    m.set(Math.round(Math.cos(a) * rr), 16 + Math.floor(rng() * 6), Math.round(Math.sin(a) * rr), 0xff3a1a, 0.9);
  }
  return m.build(SZ.tree, null, { sub, slide: true });         // leaf voxels slide along their faces in the wind (see the SWAY shader)
}

function deadTree(seed, burning, sub) {
  const rng = mulberry32(seed + 500);
  const m = new VoxelModel();
  m.defTex = TEX.WOOD;
  const char = [0x5a4a40, 0x6e5b4d, 0x483a32, 0x7d6a5a];
  const H = 14 + Math.floor(rng() * 6);
  for (let y = 0; y < H; y++) {
    const r = y < 4 ? 1.6 : y < 10 ? 1.2 : 0.9;
    for (let x = -2; x <= 2; x++) for (let z = -2; z <= 2; z++)
      if (x * x + z * z <= r * r) m.set(x, y, z, jitter(char[(x + y + z) & 3], 0.1, rng));
  }
  const branches = 4 + Math.floor(rng() * 3);
  for (let b = 0; b < branches; b++) {
    let x = 0, y = 7 + Math.floor(rng() * (H - 8)), z = 0;
    const a = rng() * 6.28, len = 5 + Math.floor(rng() * 7);
    for (let s = 0; s < len; s++) {
      x += Math.cos(a) * 0.9 + (rng() - 0.5) * 0.6; z += Math.sin(a) * 0.9 + (rng() - 0.5) * 0.6; y += rng() < 0.55 ? 1 : 0;
      m.set(Math.round(x), Math.round(y), Math.round(z), jitter(char[s & 3], 0.1, rng));
      if (s < len / 2) m.set(Math.round(x), Math.round(y) - 1, Math.round(z), char[1]);
    }
    if (rng() < 0.5 || burning) m.set(Math.round(x), Math.round(y) + 1, Math.round(z), 0xff5a1a, 0.9);
  }
  m.defTex = TEX.NONE;
  if (burning) {
    for (let i = 0; i < 40; i++) {
      const x = Math.round((rng() - 0.5) * 7), z = Math.round((rng() - 0.5) * 7), y = H - 2 + Math.floor(rng() * 7 * (1 - Math.hypot(x, z) / 5));
      m.set(x, y, z, rng() < 0.5 ? 0xff8a1e : 0xffc030, 1.0);
    }
  }
  // ember cracks along the trunk
  for (let i = 0; i < 6; i++) m.set(1, 1 + Math.floor(rng() * (H - 3)), 0, 0xff4a10, 0.8);
  return m.build(SZ.tree, null, { sub });
}

function tombstone(seed) {
  const rng = mulberry32(seed + 900);
  const m = new VoxelModel();
  m.defTex = TEX.STONE;
  const stone = (x, y, z) => (rng() < 0.12 ? jitter(0x3e5a35, 0.1, rng) : jitter(0x6b6b72, 0.1, rng));
  if (seed % 3 === 2) {
    m.box(-1, 0, -1, 1, 15, 1, stone);
    m.box(-4, 9, -1, 4, 11, 1, stone);
  } else {
    m.box(-4, 0, -1, 4, 11, 1, stone);
    m.box(-3, 12, -1, 3, 12, 1, stone);
    m.box(-2, 13, -1, 2, 13, 1, stone);
    m.box(-1, 5, -2, 1, 8, -2, 0x2f2f33); // engraved cross hint
  }
  m.defTex = TEX.ROCK;
  m.box(-6, 0, -4, 6, 0, 4, (x, y, z) => jitter(0x3d2a1c, 0.2, rng)); // dirt mound
  return m.build(SZ.tomb);
}

function spike(seed) {
  const rng = mulberry32(seed + 1300);
  const m = new VoxelModel();
  m.defTex = TEX.ROCK;
  const cone = (cx, cz, h, r0) => {
    for (let y = 0; y < h; y++) {
      const r = r0 * (1 - y / h) + 0.6;
      const jx = Math.round((rng() - 0.5) * 0.8), jz = Math.round((rng() - 0.5) * 0.8);
      for (let x = -Math.ceil(r); x <= Math.ceil(r); x++) for (let z = -Math.ceil(r); z <= Math.ceil(r); z++)
        if (x * x + z * z <= r * r) {
          const vein = rng() < 0.045;
          m.set(cx + x + jx, y, cz + z + jz, vein ? 0xff3a10 : jitter(0x4f3c42, 0.25, rng), vein ? 0.85 : 0);
        }
    }
  };
  cone(0, 0, 20 + Math.floor(rng() * 14), 6);
  cone(7, 3, 10 + Math.floor(rng() * 8), 4);
  cone(-6, -4, 8 + Math.floor(rng() * 8), 4);
  return m.build(SZ.spike);
}

function ruin(seed) {
  const rng = mulberry32(seed + 1700);
  const m = new VoxelModel();
  m.defTex = TEX.STONE;
  const st = () => jitter(rng() < 0.15 ? 0x3a3532 : 0x5a5550, 0.1, rng);
  if (seed % 2 === 0) {
    m.box(-6, 0, -6, 6, 1, 6, st);
    for (let y = 2; y < 20 - Math.floor(rng() * 8); y++)
      for (let x = -4; x <= 4; x++) for (let z = -4; z <= 4; z++) if (x * x + z * z <= 16 && (y % 5 !== 0 || x * x + z * z > 9)) m.set(x, y, z, st());
  } else {
    for (let x = -10; x <= 10; x++) {
      const hh = 10 + Math.floor(rng() * 6) - (Math.abs(x) > 6 ? 5 : 0);
      for (let y = 0; y < hh; y++) {
        if (x > -3 && x < 3 && y > 3 && y < 8) continue; // window
        for (let z = -1; z <= 1; z++) m.set(x, y, z, st());
      }
    }
    for (let i = 0; i < 12; i++) m.set(Math.round((rng() - 0.5) * 18), 1 + Math.floor(rng() * 5), 2, 0xff4a10, 0.7);
  }
  return m.build(SZ.ruin);
}

function cart() {
  const m = new VoxelModel();
  const rust = [0x7a3b22, 0x6a331d, 0x8a4a2a];
  const rng = mulberry32(4);
  m.box(-9, 2, -4, 9, 4, 4, (x, y, z) => jitter(rust[(x + z) & 1 ? 0 : 1], 0.12, rng));
  m.box(-9, 5, -4, -3, 6, 4, 0x2e2e30);        // seat
  m.box(-9, 5, 3, 9, 6, 4, 0x6a331d);
  for (const [x, z] of [[-7, -4], [-7, 4], [7, -4], [7, 4]]) {
    if (x === 7 && z === 4) continue;           // missing wheel
    m.ellipsoid(x, 1.5, z, 2.4, 2.4, 1, 0x141414);
  }
  for (const [x, z] of [[-9, -4], [-9, 4], [-2, -4], [-2, 4]]) m.box(x, 7, z, x, 14, z, 0x555560);
  m.box(-10, 15, -5, -1, 15, 5, 0x6d6d78);     // roof
  m.set(8, 5, 0, 0xff3a1a, 0.9);               // dying brake light
  return m.build(SZ.cart);
}

function bones(seed) {
  const rng = mulberry32(seed + 2100);
  const m = new VoxelModel();
  const bone = () => jitter(0xdcd2b8, 0.1, rng);
  m.ellipsoid(0, 3, -5, 3, 2.5, 3, bone);
  m.box(-2, 3, -6, -1, 4, -6, 0x201a16); m.box(1, 3, -6, 2, 4, -6, 0x201a16); // sockets
  for (let k = 0; k < 5; k++)
    for (let a = 0; a <= 10; a++) {
      const t = (a / 10) * Math.PI;
      m.set(Math.round(Math.cos(t) * 4), Math.round(Math.sin(t) * 3.2), k * 2, bone());
    }
  m.box(0, 0, -2, 0, 0, 10, bone);
  return m.build(SZ.bones);
}

function torch() {
  const m = new VoxelModel();
  const rng = mulberry32(8);
  m.defTex = TEX.WOOD;
  m.box(0, 0, 0, 1, 15, 1, (x, y, z) => jitter(0x2a2018, 0.1, rng));
  m.defTex = TEX.NONE;
  m.box(-1, 16, -1, 2, 17, 2, 0x3a3a40);
  for (let i = 0; i < 28; i++) {
    const x = Math.round(0.5 + (rng() - 0.5) * 3), z = Math.round(0.5 + (rng() - 0.5) * 3), y = 18 + Math.floor(rng() * 5 * (1 - Math.hypot(x - 0.5, z - 0.5) / 3));
    m.set(x, y, z, rng() < 0.5 ? 0xff7a14 : 0xffc23a, 1.0);
  }
  return m.build(SZ.torch);
}

/** Flag pin as two meshes so the flag can swing with the wind: { pole, flag }. Built 2x finer than the quality preset. */
export function makePinModel() {
  const sub = detail(2);
  const pm = new VoxelModel();
  pm.box(0, 0, 0, 0, 33, 0, 0xe8e8e8);
  pm.box(-1, 33, -1, 1, 34, 1, 0xffd24a, 0.6);
  const pole = pm.build(SZ.pin, [0.5, 0, 0.5], { sub });
  const fm = new VoxelModel();
  const rng = mulberry32(3);
  for (let x = 1; x <= 14; x++)
    for (let y = 0; y < 9; y++) {
      if (x > 9 && rng() < (x - 9) * 0.1 * (y % 3 === 0 ? 1.5 : 0.6)) continue; // tattered end
      fm.set(x, 25 + y, 0, y > 6 && x < 3 ? 0xe8e8e8 : 0xd01a22, 0.35);
    }
  const flag = fm.build(SZ.pin, [0.5, 34, 0.5], { sub });   // pivot at the pole, top edge of the flag
  return { pole, flag, pivotY: 34 * SZ.pin };
}
export function makeMineModel() {
  const m = new VoxelModel();
  m.box(-4, 0, -4, 4, 0, 4, (x, y, z) => ((x + z) & 1 ? 0x3a3a3e : 0x2a2a2e));
  m.box(-3, 1, -3, 3, 1, 3, 0x4a4a50);
  m.box(-1, 2, -1, 1, 2, 1, 0xff2a1a, 1.0);
  return m.build(0.09);
}

// ---- instanced scene builder ----------------------------------------------------------------
const BUCKET = 50;

export class PropField {
  constructor({ shadows = true } = {}) {
    this.group = new THREE.Group();
    this.material = makeVoxelMaterial({ sway: true });   // foliage & bark lean and flutter with the wind
    this.shadows = shadows;
    this.geo = {
      treeLush: [1, 2, 3, 4].map((s) => lushTree(s, detail(1))),
      treeDead: [1, 2, 3].map((s) => deadTree(s, false, detail(1))).concat([deadTree(7, true, detail(1))]),
      tomb: [0, 1, 2].map((s) => tombstone(s)),
      spike: [0, 1, 2].map((s) => spike(s)),
      ruin: [0, 1].map((s) => ruin(s)),
      cart: [cart()],
      bones: [0, 1].map((s) => bones(s)),
      torch: [torch()],
    };
    // trees come in three detail tiers: 2x finer per axis (half the voxel size) up close, the preset in the
    // mid-field, and a coarse version in the distance. Tiers swap in cullAround() by distance to the action.
    const tiers = (mult) => ({
      treeLush: [1, 2, 3, 4].map((s) => lushTree(s, detail(mult))),
      treeDead: [1, 2, 3].map((s) => deadTree(s, false, detail(mult))).concat([deadTree(7, true, detail(mult))]),
    });
    this.geoHi = tiers(2);
    this.geoFar = tiers(0.5);
    // the Blender-made species (when their files loaded): geometry per variant for each level. A level that did not load (a phone has no "hi") borrows the next one.
    this.species = {};
    const meta = treeMeta();
    if (meta) {
      for (const [id, sp] of Object.entries(meta.species)) {
        const n = sp.variants || 1, tier = (level) => Array.from({ length: n }, (_, v) => treeGeometry(id, v, level));
        const hi = tier('hi'), mid = tier('mid'), far = tier('far');
        const fill = (a, b, c) => a.map((g, i) => g || b[i] || c[i]);
        this.species[id] = { meta: sp, variants: n, lo: fill(mid, hi, far), hi: fill(hi, mid, far), far: fill(far, mid, hi) };
      }
    }
    this.meshes = [];
    this.lod = [];
  }

  /** Build instanced meshes for a hole's prop list; returns static colliders. */
  populate(props, terrain, colliders) {
    this.clear();
    const buckets = new Map();
    const dummy = new THREE.Object3D();
    for (const p of props) {
      const list = this.geo[p.type];
      if (!list) continue;
      const sp = p.type === 'treeLush' && p.species && p.species !== 'classic' ? this.species[p.species] : null;       // a Blender species, when its files are loaded
      const v = p.type === 'treeLush' ? p.variant + (p.variant === 0 && (p.x * 7 | 0) % 5 === 0 ? 3 : 0) : p.variant;
      const vi = sp ? p.variant % sp.variants : Math.min(v, list.length - 1);
      const key = `${p.type}|${sp ? p.species : ''}|${vi}|${Math.floor(p.x / BUCKET)}|${Math.floor(p.z / BUCKET)}`;
      let b = buckets.get(key);
      if (!b) buckets.set(key, (b = { type: p.type, vi, sp, items: [] }));
      b.items.push(p);

      const y = terrain.visualHeightAt(p.x, p.z) - 0.12;
      const sc = sp ? p.scale * SPECIES_SCALE : p.scale;
      if (sp) {
        const m = sp.meta, c = m.crowns[vi], cs = Math.cos(p.rot), sn = Math.sin(p.rot);       // the crown is not always above the trunk (a leaning cypress): turn its centre with the tree
        colliders.add({ kind: 'trunk', x: p.x, z: p.z, y, h: m.trunk.h * sc, r: m.trunk.r * sc });
        colliders.add({ kind: 'canopy', x: p.x + (c.x * cs + c.z * sn) * sc, y: y + c.y * sc, z: p.z + (c.z * cs - c.x * sn) * sc, r: c.r * sc, ry: c.ry * sc });
      } else if (p.type === 'treeLush') {
        colliders.add({ kind: 'trunk', x: p.x, z: p.z, y, h: 5 * sc, r: 0.62 * sc });
        colliders.add({ kind: 'canopy', x: p.x, y: y + 6.8 * sc, z: p.z, r: 3.3 * sc });
      } else if (p.type === 'treeDead') {
        colliders.add({ kind: 'trunk', x: p.x, z: p.z, y, h: 6 * sc, r: 0.55 * sc });
      } else if (p.type === 'tomb') colliders.add({ kind: 'trunk', x: p.x, z: p.z, y, h: 2.2 * sc, r: 0.75 * sc });
      else if (p.type === 'spike') colliders.add({ kind: 'trunk', x: p.x, z: p.z, y, h: 9 * sc, r: 1.3 * sc });
      else if (p.type === 'ruin') colliders.add({ kind: 'trunk', x: p.x, z: p.z, y, h: 9 * sc, r: 1.9 * sc });
      else if (p.type === 'cart') colliders.add({ kind: 'trunk', x: p.x, z: p.z, y, h: 2 * sc, r: 1.7 * sc });
    }
    for (const b of buckets.values()) {
      const geo = b.sp ? b.sp.lo[b.vi] : this.geo[b.type][b.vi];
      const hiGeo = b.sp ? b.sp.hi[b.vi] : this.geoHi[b.type]?.[b.vi];
      const farGeo = b.sp ? b.sp.far[b.vi] : this.geoFar[b.type]?.[b.vi];
      const im = new THREE.InstancedMesh(geo, this.material, b.items.length);
      const imHi = hiGeo ? new THREE.InstancedMesh(hiGeo, this.material, b.items.length) : null;
      const imFar = farGeo ? new THREE.InstancedMesh(farGeo, this.material, b.items.length) : null;
      b.items.forEach((p, i) => {
        dummy.position.set(p.x, terrain.visualHeightAt(p.x, p.z) - 0.12, p.z);
        dummy.rotation.set(0, p.rot, 0);
        dummy.scale.setScalar(b.sp ? p.scale * SPECIES_SCALE : p.scale);
        dummy.updateMatrix();
        im.setMatrixAt(i, dummy.matrix);
        imHi?.setMatrixAt(i, dummy.matrix);
        imFar?.setMatrixAt(i, dummy.matrix);
      });
      for (const mesh of [im, imHi, imFar]) {
        if (!mesh) continue;
        mesh.instanceMatrix.needsUpdate = true;
        mesh.computeBoundingSphere();
        mesh.castShadow = this.shadows && b.type !== 'bones';
        mesh.receiveShadow = true;
        this.group.add(mesh);
        this.meshes.push(mesh);
      }
      if (imHi) {
        imHi.visible = false; imFar.visible = false;
        im.userData.lod = imHi.userData.lod = imFar.userData.lod = true;
        this.lod.push({ lo: im, hi: imHi, far: imFar });
      }
    }
  }

  /** Hide buckets beyond `r`; trees pick a detail tier by distance (finest < hiDist, coarse > farDist). `extra`: more points to keep visible. */
  cullAround(x, z, r, hiDist = 55, farDist = 170, extra = null) {
    const near2 = (cx, cz, R) => {
      let dx = cx - x, dz = cz - z, ok = dx * dx + dz * dz < R * R;
      if (!ok && extra) for (const e of extra) { dx = cx - e.x; dz = cz - e.z; if (dx * dx + dz * dz < R * R) { ok = true; break; } }
      return ok;
    };
    const dist = (cx, cz) => {
      let d = Math.hypot(cx - x, cz - z);
      if (extra) for (const e of extra) d = Math.min(d, Math.hypot(cx - e.x, cz - e.z));
      return d;
    };
    for (const m of this.meshes) {
      if (m.userData.lod) continue;
      const s = m.boundingSphere;
      if (!s) continue;
      m.visible = near2(s.center.x, s.center.z, r + s.radius);
    }
    for (const p of this.lod) {
      const s = p.lo.boundingSphere;
      if (!s) continue;
      const d = dist(s.center.x, s.center.z) - s.radius;
      const inRange = d < r;
      p.hi.visible = inRange && d < hiDist;
      p.lo.visible = inRange && d >= hiDist && d < farDist;
      p.far.visible = inRange && d >= farDist;
    }
  }

  clear() {
    for (const m of this.meshes) { this.group.remove(m); m.dispose(); }
    this.meshes.length = 0;
    this.lod.length = 0;
  }
}



