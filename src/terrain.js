import * as THREE from 'three';
import { clamp, hash2, hexToRgb } from './util.js';
import { makeVoxelMaterial, packA, TEX, RELIEF_MAX } from './voxel.js';
import { SPEED_DEFAULTS, greenRoll, fairwayRoll, fairwayBounce, cleanSpeeds, FRINGE_PER_GREEN } from './speeds.js';
export { SPEED_DEFAULTS };

export const SURF = {
  FAIRWAY: 0, ROUGH: 1, DEEP: 2, SAND: 3, GREEN: 4, FRINGE: 5, TEE: 6, LAVA: 7, SCORCH: 8, ROCK: 9, CUP: 10,
};

// Physical behaviour per surface. e = bounce restitution, mu = contact friction, roll = rolling resistance,
// power = shot power multiplier from this lie, disp = extra shot dispersion from this lie.
export const SURF_PROPS = [
  /* FAIRWAY */ { name: 'Fairway', e: fairwayBounce(SPEED_DEFAULTS.fairways), mu: 0.4, roll: fairwayRoll(SPEED_DEFAULTS.fairways), power: 1.0, disp: 0.0, color: 0x2f9a2c },
  /* ROUGH   */ { name: 'Rough', e: 0.3, mu: 0.6, roll: 0.95, power: 0.82, disp: 0.25, color: 0x1d6a26 },
  /* DEEP    */ { name: 'Charred Rough', e: 0.2, mu: 0.75, roll: 1.5, power: 0.62, disp: 0.5, color: 0x75693a },
  /* SAND    */ { name: 'Ash Bunker', e: 0.08, mu: 0.9, roll: 2.6, power: 0.7, disp: 0.3, color: 0xc4a66a },
  /* GREEN   */ { name: 'Green', e: 0.42, mu: 0.3, roll: greenRoll(SPEED_DEFAULTS.greens), power: 1.0, disp: 0.0, color: 0x38c548 },
  /* FRINGE  */ { name: 'Fringe', e: 0.4, mu: 0.4, roll: greenRoll(SPEED_DEFAULTS.greens) * FRINGE_PER_GREEN, power: 0.95, disp: 0.05, color: 0x2fa238 },
  /* TEE     */ { name: 'Tee Box', e: fairwayBounce(SPEED_DEFAULTS.fairways), mu: 0.4, roll: fairwayRoll(SPEED_DEFAULTS.fairways), power: 1.0, disp: 0.0, color: 0x46b83e },
  /* LAVA    */ { name: 'Lava', e: 0, mu: 1, roll: 5, power: 0, disp: 0, color: 0xff4a10 },
  /* SCORCH  */ { name: 'Scorched Crater', e: 0.1, mu: 0.85, roll: 1.8, power: 0.6, disp: 0.45, color: 0x55392c },
  /* ROCK    */ { name: 'Hellrock', e: 0.55, mu: 0.5, roll: 0.6, power: 0.7, disp: 0.5, color: 0x60484a },
  /* CUP     */ { name: 'Cup', e: 0.1, mu: 0.8, roll: 0.5, power: 1, disp: 0, color: 0x050505 },
];

/**
 * The surface table for a course with its own speeds ({ greens, fairways }, e.g. the course object): the greens, fringe, fairways and tees change,
 * everything else is as in SURF_PROPS. A terrain carries it as `terrain.props`, which the ball's physics reads.
 */
const propsCache = new Map();
export function surfProps(speeds) {
  const s = cleanSpeeds(speeds), key = s.greens + '|' + s.fairways;
  let t = propsCache.get(key);
  if (!t) {
    t = SURF_PROPS.map((p) => ({ ...p }));
    t[SURF.GREEN].roll = greenRoll(s.greens);
    t[SURF.FRINGE].roll = greenRoll(s.greens) * FRINGE_PER_GREEN;
    for (const k of [SURF.FAIRWAY, SURF.TEE]) { t[k].roll = fairwayRoll(s.fairways); t[k].e = fairwayBounce(s.fairways); }
    propsCache.set(key, t);
  }
  return t;
}

const DIRT = hexToRgb(0x6a4a34);
const SURF_TEX = [TEX.GRASS, TEX.GRASS, TEX.GRASS, TEX.SAND, TEX.GRASS, TEX.GRASS, TEX.GRASS, TEX.LAVA, TEX.ROCK, TEX.ROCK, TEX.NONE];
// Depth of the ground relief per surface, in metres: how far the small voxels that make up the top of a column may sink below it.
// Mown grass is close to flat and a green perfectly so; rough is shaggy, charred rough and rock broken up.
export const SURF_RELIEF = [/* FAIRWAY */ 0.007, /* ROUGH */ 0.034, /* DEEP */ 0.07, /* SAND */ 0.022, /* GREEN */ 0, /* FRINGE */ 0.004, /* TEE */ 0.005, /* LAVA */ 0, /* SCORCH */ 0.045, /* ROCK */ 0.06, /* CUP */ 0];
const REL = SURF_RELIEF.map((m) => Math.round((m / RELIEF_MAX) * 255));
const CHUNK = 32;

// Scratch buffers sized for the worst case of one chunk (20 verts/column).
const MAXV = CHUNK * CHUNK * 20;
const sPos = new Float32Array(MAXV * 3);
const sNor = new Int8Array(MAXV * 3);
const sCol = new Uint8Array(MAXV * 4);
const sRel = new Uint8Array(MAXV);
const sIdx = new Uint16Array(CHUNK * CHUNK * 30);

let vc = 0, ic = 0;     // write cursors into the scratch buffers (one chunk is meshed at a time)

/** Append one quad (4 vertices, 2 triangles) to the scratch buffers. Allocation-free: this runs millions of times. */
function quad(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, nxn, nyn, nzn, col, b0, b1, b2, b3, tex, rel = 0) {
  const p = vc * 3, c4 = vc * 4;
  sRel[vc] = sRel[vc + 1] = sRel[vc + 2] = sRel[vc + 3] = rel;
  sPos[p] = ax; sPos[p + 1] = ay; sPos[p + 2] = az;
  sPos[p + 3] = bx; sPos[p + 4] = by; sPos[p + 5] = bz;
  sPos[p + 6] = cx; sPos[p + 7] = cy; sPos[p + 8] = cz;
  sPos[p + 9] = dx; sPos[p + 10] = dy; sPos[p + 11] = dz;
  const nx7 = nxn * 127, ny7 = nyn * 127, nz7 = nzn * 127;
  const r = col[0], g = col[1], b = col[2];
  const a0 = packA(0, tex, col[3]), a1 = packA(1, tex, col[3]), a2 = packA(2, tex, col[3]), a3 = packA(3, tex, col[3]);
  sNor[p] = nx7; sNor[p + 1] = ny7; sNor[p + 2] = nz7;
  sNor[p + 3] = nx7; sNor[p + 4] = ny7; sNor[p + 5] = nz7;
  sNor[p + 6] = nx7; sNor[p + 7] = ny7; sNor[p + 8] = nz7;
  sNor[p + 9] = nx7; sNor[p + 10] = ny7; sNor[p + 11] = nz7;
  sCol[c4] = r * b0; sCol[c4 + 1] = g * b0; sCol[c4 + 2] = b * b0; sCol[c4 + 3] = a0;
  sCol[c4 + 4] = r * b1; sCol[c4 + 5] = g * b1; sCol[c4 + 6] = b * b1; sCol[c4 + 7] = a1;
  sCol[c4 + 8] = r * b2; sCol[c4 + 9] = g * b2; sCol[c4 + 10] = b * b2; sCol[c4 + 11] = a2;
  sCol[c4 + 12] = r * b3; sCol[c4 + 13] = g * b3; sCol[c4 + 14] = b * b3; sCol[c4 + 15] = a3;
  sIdx[ic++] = vc; sIdx[ic++] = vc + 1; sIdx[ic++] = vc + 2;
  sIdx[ic++] = vc; sIdx[ic++] = vc + 2; sIdx[ic++] = vc + 3;
  vc += 4;
}

export class Terrain {
  /**
   * @param {object} d {nx,nz,cell,ox,oz,heights,surf,vstep}
   * @param {object} opts {shadows}
   */
  constructor(d, opts = {}) {
    Object.assign(this, { nx: d.nx, nz: d.nz, cell: d.cell, ox: d.ox, oz: d.oz, heights: d.heights, surf: d.surf });
    this.vstep = d.vstep || 0.0625;
    this.shadows = !!opts.shadows;
    this.group = new THREE.Group();
    this.material = makeVoxelMaterial({ bevel: 0.55, relief: true });
    this.cx = Math.ceil(this.nx / CHUNK);
    this.cz = Math.ceil(this.nz / CHUNK);
    this.chunks = new Array(this.cx * this.cz);
    this.dirty = new Set();
    this.lodQueue = new Map();                       // chunk slot -> wanted level, built in time slices by update()
    this.maxX = this.ox + this.nx * this.cell;
    this.maxZ = this.oz + this.nz * this.cell;
    this.setLodRadii(opts.lodScale ?? 1);
    // Build only the level each chunk needs from where the camera starts (far chunks never pay for full detail).
    const foci = opts.foci || [opts.focus || { x: this.ox + (this.nx * this.cell) / 2, z: this.oz }];
    for (let cj = 0; cj < this.cz; cj++)
      for (let ci = 0; ci < this.cx; ci++) {
        const ch = this._chunk(ci, cj);
        ch.level = Math.min(...foci.map((f) => this._rawLevel(Math.hypot(ch.x - f.x, ch.z - f.z))));
        this.buildChunk(ci, cj, ch.level);
        this._applyVis(ch);
      }
  }

  // ---- queries ----------------------------------------------------------------------------
  /** Playable area: the outer ring of the grid falls away into the lava abyss. */
  inBounds(x, z, m = 11) { return x > this.ox + m && z > this.oz + m && x < this.maxX - m && z < this.maxZ - m; }

  /** Height of the *rendered* voxel column top (what the eye sees) – use for planting feet, props, mines. */
  visualHeightAt(x, z) { return Math.round(this.heights[this.col(x, z)] / this.vstep) * this.vstep; }

  col(x, z) {
    const i = clamp(Math.floor((x - this.ox) / this.cell), 0, this.nx - 1);
    const j = clamp(Math.floor((z - this.oz) / this.cell), 0, this.nz - 1);
    return j * this.nx + i;
  }

  surfaceAt(x, z) { return this.surf[this.col(x, z)]; }

  /** Bilinear height sampled between column centres. */
  heightAt(x, z) {
    const u = (x - this.ox) / this.cell - 0.5, v = (z - this.oz) / this.cell - 0.5;
    let i0 = Math.floor(u), j0 = Math.floor(v);
    const fx = u - i0, fz = v - j0;
    const i1 = clamp(i0 + 1, 0, this.nx - 1), j1 = clamp(j0 + 1, 0, this.nz - 1);
    i0 = clamp(i0, 0, this.nx - 1); j0 = clamp(j0, 0, this.nz - 1);
    const h = this.heights, n = this.nx;
    const a = h[j0 * n + i0], b = h[j0 * n + i1], c = h[j1 * n + i0], d = h[j1 * n + i1];
    return (a * (1 - fx) + b * fx) * (1 - fz) + (c * (1 - fx) + d * fx) * fz;
  }

  normalAt(x, z, out) {
    const e = this.cell * 0.75;
    const dx = (this.heightAt(x + e, z) - this.heightAt(x - e, z)) / (2 * e);
    const dz = (this.heightAt(x, z + e) - this.heightAt(x, z - e)) / (2 * e);
    const l = Math.hypot(dx, 1, dz);
    out.set(-dx / l, 1 / l, -dz / l);
    return out;
  }

  /** How rough the ground is within `r` metres (std-dev of height) – used for lie quality. */
  roughness(x, z, r = 1.4) {
    let s = 0, s2 = 0, n = 0;
    for (let a = -1; a <= 1; a++)
      for (let b = -1; b <= 1; b++) {
        const h = this.heightAt(x + a * r, z + b * r);
        s += h; s2 += h * h; n++;
      }
    const m = s / n;
    return Math.sqrt(Math.max(0, s2 / n - m * m));
  }

  // ---- deformation ------------------------------------------------------------------------
  /** Radial crater/dent. depth in metres; rim raises ground just outside the bowl. */
  dent(x, z, r, depth, { rim = 0.18, surf = -1, rimW = 0.4, soft = true } = {}) {
    const R = r * (1 + rimW), c = this.cell;
    const i0 = clamp(Math.floor((x - R - this.ox) / c), 0, this.nx - 1);
    const i1 = clamp(Math.floor((x + R - this.ox) / c), 0, this.nx - 1);
    const j0 = clamp(Math.floor((z - R - this.oz) / c), 0, this.nz - 1);
    const j1 = clamp(Math.floor((z + R - this.oz) / c), 0, this.nz - 1);
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const idx = j * this.nx + i;
        const s = this.surf[idx];
        if (s === SURF.LAVA || s === SURF.CUP) continue;
        const px = this.ox + (i + 0.5) * c, pz = this.oz + (j + 0.5) * c;
        const d = Math.hypot(px - x, pz - z);
        if (d > R) continue;
        let dh;
        if (d < r) dh = -depth * 0.5 * (1 + Math.cos((Math.PI * d) / r));
        else dh = depth * rim * 0.5 * (1 + Math.cos((Math.PI * (d - r)) / (R - r)));
        this.heights[idx] += dh;
        if (surf >= 0 && d < r * 0.95 && s !== SURF.GREEN) this.surf[idx] = surf;
        else if (surf >= 0 && d < r * 0.95 && soft) this.surf[idx] = surf;
      }
    this.markDirty(i0 - 1, i1 + 1, j0 - 1, j1 + 1);
  }

  /** Stamp a surface type in a disc without changing heights. */
  paint(x, z, r, surf) {
    const c = this.cell;
    const i0 = clamp(Math.floor((x - r - this.ox) / c), 0, this.nx - 1);
    const i1 = clamp(Math.floor((x + r - this.ox) / c), 0, this.nx - 1);
    const j0 = clamp(Math.floor((z - r - this.oz) / c), 0, this.nz - 1);
    const j1 = clamp(Math.floor((z + r - this.oz) / c), 0, this.nz - 1);
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const px = this.ox + (i + 0.5) * c, pz = this.oz + (j + 0.5) * c;
        const idx = j * this.nx + i;
        if (this.surf[idx] === SURF.LAVA || this.surf[idx] === SURF.CUP) continue;
        if (Math.hypot(px - x, pz - z) <= r) this.surf[idx] = surf;
      }
    this.markDirty(i0, i1, j0, j1);
  }

  /** Sink the cup. r is the pit radius in metres (callers keep it >= ~0.75 cell so at least one column is carved). */
  carveCup(x, z, depth = 0.5, r = 0.23) {
    const c = this.cell;
    const i0 = clamp(Math.floor((x - r - this.ox) / c), 0, this.nx - 1), i1 = clamp(Math.floor((x + r - this.ox) / c), 0, this.nx - 1);
    const j0 = clamp(Math.floor((z - r - this.oz) / c), 0, this.nz - 1), j1 = clamp(Math.floor((z + r - this.oz) / c), 0, this.nz - 1);
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const px = this.ox + (i + 0.5) * c, pz = this.oz + (j + 0.5) * c;
        if (Math.hypot(px - x, pz - z) > r) continue;
        const idx = j * this.nx + i;
        this.heights[idx] -= depth;
        this.surf[idx] = SURF.CUP;
      }
    this.markDirty(i0 - 1, i1 + 1, j0 - 1, j1 + 1);
  }

  markDirty(i0, i1, j0, j1) {
    const ci0 = clamp(Math.floor(i0 / CHUNK), 0, this.cx - 1), ci1 = clamp(Math.floor(i1 / CHUNK), 0, this.cx - 1);
    const cj0 = clamp(Math.floor(j0 / CHUNK), 0, this.cz - 1), cj1 = clamp(Math.floor(j1 / CHUNK), 0, this.cz - 1);
    for (let cj = cj0; cj <= cj1; cj++) for (let ci = ci0; ci <= ci1; ci++) this.dirty.add(cj * this.cx + ci);
  }

  /**
   * Time-sliced chunk work (msBudget per call): first re-mesh chunks changed by deformation (the level currently
   * on screen; other levels are marked stale), then build levels requested by updateLOD().
   */
  update(msBudget = 3) {
    if (!this.dirty.size && !this.lodQueue.size) return;
    const t0 = performance.now();
    for (const id of this.dirty) {
      const ch = this._chunk(id % this.cx, (id / this.cx) | 0);
      for (let l = 0; l < 4; l++) if (ch.meshes[l]) ch.stale[l] = true;
      this.buildChunk(ch.ci, ch.cj, ch.level);
      this._applyVis(ch);
      this.dirty.delete(id);
      if (performance.now() - t0 > msBudget) return;
    }
    // nearest chunks first; at most one full-detail build per call (they cost 5-10x a coarse one)
    let fullBuilt = 0;
    while (this.lodQueue.size && performance.now() - t0 <= msBudget) {
      let best = null;
      for (const e of this.lodQueue.values()) {
        if (e.level === 0 && fullBuilt >= 1) continue;
        if (!best || e.d < best.d) best = e;
      }
      if (!best) break;
      this.lodQueue.delete(best.slot);
      const ch = this.chunks[best.slot];
      this.buildChunk(ch.ci, ch.cj, best.level);
      if (best.level === 0) fullBuilt++;
      if (best.show) { ch.level = best.level; this._freeFar(ch); }
      this._applyVis(ch);
    }
  }

  /** Release meshes two or more levels away from what the chunk shows (they are cheap to rebuild, costly to keep). */
  _freeFar(ch) {
    for (let l = 0; l < 4; l++) {
      if (Math.abs(l - ch.level) >= 2 && ch.meshes[l]) {
        this.group.remove(ch.meshes[l]); ch.meshes[l].geometry.dispose(); ch.meshes[l] = null; ch.stale[l] = false;
      }
    }
  }

  // ---- chunks & level of detail -----------------------------------------------------------
  /** Level L draws a chunk with (2^L x 2^L) columns merged into one voxel: 1, 4, 16, 64x fewer triangles. */
  _chunk(ci, cj) {
    const slot = cj * this.cx + ci;
    let ch = this.chunks[slot];
    if (!ch) {
      const i0 = ci * CHUNK, j0 = cj * CHUNK;
      const w = Math.min(CHUNK, this.nx - i0) * this.cell, d = Math.min(CHUNK, this.nz - j0) * this.cell;
      ch = this.chunks[slot] = {
        ci, cj, slot, meshes: [null, null, null, null], stale: [false, false, false, false], level: 0, culled: false,
        x: this.ox + i0 * this.cell + w / 2, z: this.oz + j0 * this.cell + d / 2, radius: Math.hypot(w, d) / 2 + 4,
      };
    }
    return ch;
  }

  /** LOD band radii scale with the voxel size: a voxel is ~1.5-2 px at the first boundary and shrinks from there. */
  setLodRadii(scale = 1) {
    const c = this.cell * scale;
    this.lodR = [c * 560, c * 1100, c * 1750];
  }

  _rawLevel(d) { const r = this.lodR; return d < r[0] ? 0 : d < r[1] ? 1 : d < r[2] ? 2 : 3; }

  _levelFor(d, cur) {
    const raw = this._rawLevel(d);
    if (cur === undefined || raw >= cur) return raw;
    return d < this.lodR[cur - 1] * 0.92 ? raw : cur;  // hysteresis: refine only once clearly inside the finer band
  }

  _applyVis(ch) {
    for (let l = 0; l < 4; l++) { const m = ch.meshes[l]; if (m) m.visible = !ch.culled && l === ch.level; }
  }

  /**
   * Choose each chunk's detail level around the focus point and hide chunks beyond `cull` metres.
   * `extra` lists further points that must stay detailed and visible (a rival's golfer shown in a picture-in-picture view).
   */
  updateLOD(fx, fz, cull = 400, scale = 1, extra = null) {
    this.setLodRadii(scale);
    for (const ch of this.chunks) {
      let d = Math.hypot(ch.x - fx, ch.z - fz);
      if (extra) for (const e of extra) { const de = Math.hypot(ch.x - e.x, ch.z - e.z); if (de < d) d = de; }
      ch.culled = d > cull + ch.radius;
      const want = this._levelFor(d, ch.level);
      this.lodQueue.delete(ch.slot);
      if (want !== ch.level) {
        const m = ch.meshes[want];
        if (m && !ch.stale[want]) { ch.level = want; this._freeFar(ch); }
        else if (!ch.culled) this.lodQueue.set(ch.slot, { slot: ch.slot, level: want, d, show: true });   // keep the old level until ready
      } else if (!ch.culled) {
        // prefetch: if the camera is closing in, build the finer level before it is needed
        const pre = this._rawLevel(d * 0.72);
        if (pre < ch.level && (!ch.meshes[pre] || ch.stale[pre])) this.lodQueue.set(ch.slot, { slot: ch.slot, level: pre, d: d + 1000, show: false });
      }
      this._applyVis(ch);
    }
  }

  // ---- meshing ----------------------------------------------------------------------------
  colorAt(i, j, s, h) {
    const px = this.ox + (i + 0.5) * this.cell, pz = this.oz + (j + 0.5) * this.cell;
    const base = hexToRgb(SURF_PROPS[s].color);
    let v = 0.93 + hash2(i, j) * 0.14;
    let glow = 0;
    if (s === SURF.FAIRWAY || s === SURF.TEE || s === SURF.GREEN || s === SURF.FRINGE) {
      // mowing stripes
      const stripe = Math.floor(pz / (s === SURF.GREEN ? 2.2 : 4)) & 1;
      v *= stripe ? 1.1 : 0.9;
      v *= 0.95 + 0.07 * Math.sin(px * 0.35) * Math.cos(pz * 0.31);
    } else if (s === SURF.ROUGH) {
      v *= 0.9 + 0.2 * hash2(i >> 1, j >> 1);
    } else if (s === SURF.DEEP) {
      v *= 0.92 + 0.34 * hash2(i >> 1, (j >> 1) + 77);
    } else if (s === SURF.SAND) {
      v *= 0.96 + 0.08 * Math.sin(pz * 1.9 + px * 0.7);
    } else if (s === SURF.LAVA) {
      v = 0.75 + 0.5 * hash2(i * 3, j * 5); glow = 0.95;
    } else if (s === SURF.ROCK) {
      v *= 0.84 + 0.55 * hash2(i >> 2, j >> 2);
      v *= clamp(0.82 + h * 0.012, 0.7, 1.8);
      if (hash2(i + 91, j + 13) > 0.975) { glow = 0.55; return [255 * 0.75, 70, 20, glow]; } // ember cracks
    } else if (s === SURF.SCORCH) {
      v *= 0.86 + 0.45 * hash2(i, j + 5);
      if (hash2(i + 5, j + 9) > 0.93) glow = 0.35;
    }
    return [clamp(base[0] * v, 0, 255), clamp(base[1] * v, 0, 255), clamp(base[2] * v, 0, 255), glow];
  }

  meshChunk0(ci, cj) {
    const i0 = ci * CHUNK, j0 = cj * CHUNK;
    const i1 = Math.min(i0 + CHUNK, this.nx), j1 = Math.min(j0 + CHUNK, this.nz);
    const { nx, nz, cell, ox, oz, vstep } = this;
    const H = this.heights;
    const q = (i, j, fallback) => (i < 0 || j < 0 || i >= nx || j >= nz ? fallback - 3 : Math.round(H[j * nx + i] / vstep) * vstep);
    vc = 0; ic = 0;


    let minY = 1e9, maxY = -1e9;
    for (let j = j0; j < j1; j++) {
      for (let i = i0; i < i1; i++) {
        const idx = j * nx + i;
        const h = Math.round(H[idx] / vstep) * vstep;
        const s = this.surf[idx];
        const col = this.colorAt(i, j, s, H[idx]);
        const x0 = ox + i * cell, x1 = x0 + cell, z0 = oz + j * cell, z1 = z0 + cell;
        if (h < minY) minY = h; if (h > maxY) maxY = h;
        // top: (x0,z0),(x0,z1),(x1,z1),(x1,z0)
        quad(x0, h, z0, x0, h, z1, x1, h, z1, x1, h, z0, 0, 1, 0, col, 1, 1, 1, 1, SURF_TEX[s], REL[s]);

        const side = (nh, kind) => {
          if (nh >= h) return;
          const drop = h - nh;
          const t = clamp(drop / 0.7, 0, 1) * 0.85;
          const sc = [
            col[0] + (DIRT[0] * (s === SURF.LAVA ? 2 : 1) - col[0]) * t,
            col[1] + (DIRT[1] - col[1]) * t,
            col[2] + (DIRT[2] - col[2]) * t,
            s === SURF.LAVA ? col[3] : col[3] * (1 - t),
          ];
          const lo = nh, hi = h;
          const sh = 0.78, sl = 0.5, stex = t > 0.3 ? TEX.ROCK : SURF_TEX[s];
          switch (kind) {
            case 0: // +X
              quad(x1, lo, z0, x1, hi, z0, x1, hi, z1, x1, lo, z1, 1, 0, 0, sc, sl, sh, sh, sl, stex); break;
            case 1: // -X
              quad(x0, lo, z0, x0, lo, z1, x0, hi, z1, x0, hi, z0, -1, 0, 0, sc, sl, sl, sh, sh, stex); break;
            case 2: // +Z
              quad(x0, lo, z1, x1, lo, z1, x1, hi, z1, x0, hi, z1, 0, 0, 1, sc, sl, sl, sh, sh, stex); break;
            default: // -Z
              quad(x0, lo, z0, x0, hi, z0, x1, hi, z0, x1, lo, z0, 0, 0, -1, sc, sl, sh, sh, sl, stex);
          }
        };
        side(q(i + 1, j, h), 0);
        side(q(i - 1, j, h), 1);
        side(q(i, j + 1, h), 2);
        side(q(i, j - 1, h), 3);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(sPos.slice(0, vc * 3), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(sNor.slice(0, vc * 3), 3, true));
    geo.setAttribute('vcol', new THREE.BufferAttribute(sCol.slice(0, vc * 4), 4, true));
    geo.setAttribute('vrl', new THREE.BufferAttribute(sRel.slice(0, vc), 1, true));
    geo.setIndex(new THREE.BufferAttribute(sIdx.slice(0, ic), 1));
    geo.computeBoundingSphere();

    return geo;
  }

  /** Meshes a chunk at level >= 1: blocks of (2^level)^2 columns become single voxels with averaged height. */
  meshChunkLod(ci, cj, level) {
    const s = 1 << level;
    const i0 = ci * CHUNK, j0 = cj * CHUNK;
    const i1 = Math.min(i0 + CHUNK, this.nx), j1 = Math.min(j0 + CHUNK, this.nz);
    const { nx, nz, cell, ox, oz } = this;
    const H = this.heights;
    const vq = this.vstep * Math.min(s, 4);
    const SKIRT = 1.5;          // perimeter skirts hide cracks against neighbouring chunks at other levels
    const blockH = (bi, bj) => {
      let sum = 0, n = 0;
      for (let b = bj * s; b < bj * s + s; b++) {
        if (b < 0 || b >= nz) continue;
        for (let a = bi * s; a < bi * s + s; a++) { if (a < 0 || a >= nx) continue; sum += H[b * nx + a]; n++; }
      }
      return n ? Math.round(sum / n / vq) * vq : null;
    };
    const bi0 = i0 / s, bi1 = Math.ceil(i1 / s), bj0 = j0 / s, bj1 = Math.ceil(j1 / s);
    vc = 0; ic = 0;

    for (let bj = bj0; bj < bj1; bj++) {
      for (let bi = bi0; bi < bi1; bi++) {
        const h = blockH(bi, bj);
        if (h === null) continue;
        const ci_ = Math.min(nx - 1, bi * s + (s >> 1)), cj_ = Math.min(nz - 1, bj * s + (s >> 1));
        const idx = cj_ * nx + ci_, surf = this.surf[idx];
        const col = this.colorAt(ci_, cj_, surf, H[idx]);
        const x0 = ox + bi * s * cell, x1 = x0 + s * cell, z0 = oz + bj * s * cell, z1 = z0 + s * cell;
        quad(x0, h, z0, x0, h, z1, x1, h, z1, x1, h, z0, 0, 1, 0, col, 1, 1, 1, 1, SURF_TEX[surf], REL[surf]);
        const side = (lo, kind) => {
          if (lo >= h) return;
          const t = clamp((h - lo) / 0.7, 0, 1) * 0.85;
          const sc = [
            col[0] + (DIRT[0] * (surf === SURF.LAVA ? 2 : 1) - col[0]) * t,
            col[1] + (DIRT[1] - col[1]) * t,
            col[2] + (DIRT[2] - col[2]) * t,
            surf === SURF.LAVA ? col[3] : col[3] * (1 - t),
          ];
          const hi = h, sh = 0.78, sl = 0.5, stex = t > 0.3 ? TEX.ROCK : SURF_TEX[surf];
          switch (kind) {
            case 0: quad(x1, lo, z0, x1, hi, z0, x1, hi, z1, x1, lo, z1, 1, 0, 0, sc, sl, sh, sh, sl, stex); break;
            case 1: quad(x0, lo, z0, x0, lo, z1, x0, hi, z1, x0, hi, z0, -1, 0, 0, sc, sl, sl, sh, sh, stex); break;
            case 2: quad(x0, lo, z1, x1, lo, z1, x1, hi, z1, x0, hi, z1, 0, 0, 1, sc, sl, sl, sh, sh, stex); break;
            default: quad(x0, lo, z0, x0, hi, z0, x1, hi, z0, x1, lo, z0, 0, 0, -1, sc, sl, sh, sh, sl, stex);
          }
        };
        const nb = (a, b, edge) => {
          const n = blockH(a, b);
          let lo = n === null ? h - 3 : n;
          if (edge) lo = Math.min(lo, h - SKIRT);
          return lo;
        };
        side(nb(bi + 1, bj, bi + 1 >= bi1), 0);
        side(nb(bi - 1, bj, bi === bi0), 1);
        side(nb(bi, bj + 1, bj + 1 >= bj1), 2);
        side(nb(bi, bj - 1, bj === bj0), 3);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(sPos.slice(0, vc * 3), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(sNor.slice(0, vc * 3), 3, true));
    geo.setAttribute('vcol', new THREE.BufferAttribute(sCol.slice(0, vc * 4), 4, true));
    geo.setAttribute('vrl', new THREE.BufferAttribute(sRel.slice(0, vc), 1, true));
    geo.setIndex(new THREE.BufferAttribute(sIdx.slice(0, ic), 1));
    geo.computeBoundingSphere();
    return geo;
  }

  /** (Re)build the mesh for one chunk at one level and keep it in the chunk's slot for that level. */
  buildChunk(ci, cj, level = 0) {
    const ch = this._chunk(ci, cj);
    const geo = level === 0 ? this.meshChunk0(ci, cj) : this.meshChunkLod(ci, cj, level);
    let mesh = ch.meshes[level];
    if (!mesh) {
      mesh = new THREE.Mesh(geo, this.material);
      mesh.receiveShadow = true;
      mesh.castShadow = this.shadows && level <= 1;      // far levels never cast: they sit outside the sun's shadow box
      mesh.matrixAutoUpdate = false;
      mesh.visible = false;
      ch.meshes[level] = mesh;
      this.group.add(mesh);
    } else {
      mesh.geometry.dispose();
      mesh.geometry = geo;
    }
    ch.stale[level] = false;
    return mesh;
  }
  get voxelColumns() { return this.nx * this.nz; }

  dispose() {
    for (const ch of this.chunks) for (const m of ch.meshes) m?.geometry.dispose();
    this.material.dispose();
  }
}
