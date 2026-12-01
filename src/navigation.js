import { SURF } from './terrain.js';

// Walking cost per surface (lower = preferred). Groomed turf is cheap, so routes naturally follow the fairway.
const SURF_COST = [
  0.7,      // FAIRWAY
  1.25,     // ROUGH
  1.8,      // DEEP (charred rough)
  1.5,      // SAND
  0.7,      // GREEN
  0.8,      // FRINGE
  0.7,      // TEE
  Infinity, // LAVA
  1.6,      // SCORCH crater
  2.3,      // ROCK
  0.8,      // CUP
];

const MARGIN = 11.5;      // stay inside the playable area (the outer ring falls into the lava abyss)
const BODY = 0.7;         // golfer radius + a little breathing room around trunks, tombstones, ruins...
const MAX_SLOPE = 0.85;   // steeper than this (crater walls, cliffs) is not walkable

/**
 * Walkable-route finder: A* over a 1 m grid laid across the hole.
 * Blocks lava, the abyss, cliffs, and every static obstacle (with clearance); prefers groomed turf, so the golfer
 * walks the course instead of beelining through trees. Mini-putt obstacles can be added as a dynamic layer.
 */
export class NavGrid {
  constructor(terrain, colliders, { cell = 1 } = {}) {
    this.T = terrain;
    this.cell = cell;
    this.ox = terrain.ox + MARGIN;
    this.oz = terrain.oz + MARGIN;
    this.nx = Math.max(1, Math.floor((terrain.maxX - terrain.ox - 2 * MARGIN) / cell));
    this.nz = Math.max(1, Math.floor((terrain.maxZ - terrain.oz - 2 * MARGIN) / cell));
    this.cost = new Float32Array(this.nx * this.nz);
    this.dyn = new Uint8Array(this.nx * this.nz);
    this._build(colliders);
  }

  _build(colliders) {
    const { T, cell, nx, nz } = this;
    for (let j = 0; j < nz; j++) {
      const z = this.oz + (j + 0.5) * cell;
      for (let i = 0; i < nx; i++) {
        const x = this.ox + (i + 0.5) * cell;
        // Lava anywhere in (or just past the edge of) the cell blocks it: the terrain grid and this grid don't line up,
        // so a cell whose centre is sand can still have lava columns clipping its edge.
        let lava = false;
        for (let a = -1; a <= 1 && !lava; a++)
          for (let b = -1; b <= 1; b++) if (T.surfaceAt(x + a * 0.6 * cell, z + b * 0.6 * cell) === SURF.LAVA) { lava = true; break; }
        const c = lava ? Infinity : SURF_COST[T.surfaceAt(x, z)];
        if (c === Infinity) { this.cost[j * nx + i] = Infinity; continue; }
        const sx = (T.heightAt(x + 0.5, z) - T.heightAt(x - 0.5, z)), sz = (T.heightAt(x, z + 0.5) - T.heightAt(x, z - 0.5));
        const slope = Math.hypot(sx, sz);
        this.cost[j * nx + i] = slope > MAX_SLOPE ? Infinity : c * (1 + slope * 1.5);
      }
    }
    // static obstacles: trunks (trees, tombstones, rock spikes, ruins, wrecks). Canopies are overhead: walk under them.
    if (colliders) for (const c of colliders.all) if (c.kind === 'trunk') this._block(c.x, c.z, c.r + BODY, this.cost);
  }

  _block(x, z, r, arr, value = Infinity) {
    const { cell, nx, nz } = this;
    const i0 = Math.max(0, Math.floor((x - r - this.ox) / cell)), i1 = Math.min(nx - 1, Math.floor((x + r - this.ox) / cell));
    const j0 = Math.max(0, Math.floor((z - r - this.oz) / cell)), j1 = Math.min(nz - 1, Math.floor((z + r - this.oz) / cell));
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const px = this.ox + (i + 0.5) * cell, pz = this.oz + (j + 0.5) * cell;
        if ((px - x) * (px - x) + (pz - z) * (pz - z) <= r * r) arr[j * nx + i] = value;
      }
  }

  /** Replace the dynamic layer (mini-putt obstacles the golfer must also walk around). */
  setDynamic(obstacles) {
    this.dyn.fill(0);
    for (const o of obstacles || []) {
      if (o.kind === 'Grave Mud') continue;                       // mud is walkable
      const reach = o.pegs ? 0.9 : Math.max(o.r || 0, o.hx || 0, o.len || 0, 0.4) + (o.amp || 0);
      this._block(o.x, o.z, reach + 0.35, this.dyn, 1);
    }
  }

  cellAt(x, z) {
    const i = Math.floor((x - this.ox) / this.cell), j = Math.floor((z - this.oz) / this.cell);
    return i < 0 || j < 0 || i >= this.nx || j >= this.nz ? -1 : j * this.nx + i;
  }
  _free(idx) { return idx >= 0 && this.cost[idx] !== Infinity && this.dyn[idx] === 0; }
  _costAt(x, z) { const k = this.cellAt(x, z); return this._free(k) ? this.cost[k] : Infinity; }

  /** Nearest walkable cell to (x,z) by expanding rings, or -1. */
  nearestFree(x, z, maxR = 10) {
    const { nx, nz } = this;
    let ci = Math.floor((x - this.ox) / this.cell), cj = Math.floor((z - this.oz) / this.cell);
    ci = Math.min(nx - 1, Math.max(0, ci)); cj = Math.min(nz - 1, Math.max(0, cj));
    if (this._free(cj * nx + ci)) return cj * nx + ci;
    for (let r = 1; r <= maxR; r++) {
      let best = -1, bd = 1e9;
      for (let dj = -r; dj <= r; dj++)
        for (let di = -r; di <= r; di++) {
          if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
          const i = ci + di, j = cj + dj;
          if (i < 0 || j < 0 || i >= nx || j >= nz) continue;
          const k = j * nx + i;
          if (!this._free(k)) continue;
          const d = di * di + dj * dj;
          if (d < bd) { bd = d; best = k; }
        }
      if (best >= 0) return best;
    }
    return -1;
  }

  /** Is the straight segment a->b walkable? Returns its summed walking cost, or Infinity if it hits something. */
  lineCost(ax, az, bx, bz) {
    const len = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.ceil(len / 0.4));
    let sum = 0;
    for (let k = 0; k <= n; k++) {
      const f = k / n;
      const c = this._costAt(ax + (bx - ax) * f, az + (bz - az) * f);
      if (c === Infinity) return Infinity;
      sum += c * (len / n);
    }
    return sum;
  }

  /** Does the straight line a->b stay walkable? (used to measure how bad the old beeline was) */
  lineClear(ax, az, bx, bz) { return this.lineCost(ax, az, bx, bz) !== Infinity; }

  /**
   * Route from (sx,sz) to (gx,gz). Returns { pts: [{x,z}...], length } (pts excludes the start; the last point is the goal),
   * or null when no route exists.
   */
  findPath(sx, sz, gx, gz) {
    const { nx, nz, cost } = this;
    const s = this.nearestFree(sx, sz), g = this.nearestFree(gx, gz);
    if (s < 0 || g < 0) return null;
    const gi = g % nx, gj = (g / nx) | 0;

    const N = nx * nz;
    const gScore = new Float32Array(N).fill(Infinity);
    const came = new Int32Array(N).fill(-1);
    const closed = new Uint8Array(N);
    // binary min-heap of (f, idx)
    const hf = [], hi = [];
    const push = (f, i) => {
      let k = hf.length; hf.push(f); hi.push(i);
      while (k > 0) { const p = (k - 1) >> 1; if (hf[p] <= f) break; hf[k] = hf[p]; hi[k] = hi[p]; k = p; }
      hf[k] = f; hi[k] = i;
    };
    const pop = () => {
      const top = hi[0], lf = hf.pop(), li = hi.pop();
      const n = hf.length;
      if (n > 0) {
        let k = 0;
        for (;;) {
          let c = 2 * k + 1;
          if (c >= n) break;
          if (c + 1 < n && hf[c + 1] < hf[c]) c++;
          if (hf[c] >= lf) break;
          hf[k] = hf[c]; hi[k] = hi[c]; k = c;
        }
        hf[k] = lf; hi[k] = li;
      }
      return top;
    };
    const H = (i, j) => { const dx = Math.abs(i - gi), dz = Math.abs(j - gj); return (Math.max(dx, dz) + 0.4142 * Math.min(dx, dz)) * 0.62; };

    gScore[s] = 0;
    push(H(s % nx, (s / nx) | 0), s);
    let expanded = 0;
    while (hf.length) {
      const cur = pop();
      if (closed[cur]) continue;
      closed[cur] = 1;
      if (cur === g) break;
      if (++expanded > 140000) return null;
      const ci = cur % nx, cj = (cur / nx) | 0;
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -1; di <= 1; di++) {
          if (!di && !dj) continue;
          const ni = ci + di, nj = cj + dj;
          if (ni < 0 || nj < 0 || ni >= nx || nj >= nz) continue;
          const nIdx = nj * nx + ni;
          if (closed[nIdx] || !this._free(nIdx)) continue;
          if (di && dj && (!this._free(cj * nx + ni) || !this._free(nj * nx + ci))) continue;     // no cutting corners
          const step = (di && dj ? 1.4142 : 1) * 0.5 * (cost[cur] + cost[nIdx]);
          const ng = gScore[cur] + step;
          if (ng < gScore[nIdx]) { gScore[nIdx] = ng; came[nIdx] = cur; push(ng + H(ni, nj), nIdx); }
        }
    }
    if (!closed[g]) return null;

    // reconstruct, with cumulative cost for the smoothing pass
    const cells = [];
    for (let c = g; c !== -1; c = came[c]) cells.push(c);
    cells.reverse();
    const pts = cells.map((c) => ({ x: this.ox + ((c % nx) + 0.5) * this.cell, z: this.oz + (((c / nx) | 0) + 0.5) * this.cell }));
    const cum = cells.map((c) => gScore[c]);
    return this._smooth(sx, sz, pts, cum, gx, gz);
  }

  /**
   * String-pulling: drop waypoints whose neighbours can be joined by a clear straight line — but only if that line
   * isn't more expensive than the route it replaces. That keeps the golfer on the fairway instead of cutting across rough.
   */
  _smooth(sx, sz, pts, cum, gx, gz) {
    // route: real start -> grid path -> real goal
    const P = [{ x: sx, z: sz }, ...pts, { x: gx, z: gz }];
    const C = [0, ...cum.map((c) => c + 0.5), (cum[cum.length - 1] || 0) + 1];
    const out = [];
    let i = 0;
    while (i < P.length - 1) {
      let next = i + 1;
      const far = Math.min(P.length - 1, i + 60);
      for (let j = far; j > i + 1; j--) {
        const lc = this.lineCost(P[i].x, P[i].z, P[j].x, P[j].z);
        if (lc !== Infinity && lc <= (C[j] - C[i]) * 1.06 + 0.5) { next = j; break; }
      }
      out.push(P[next]);
      i = next;
    }
    let length = 0, px = sx, pz = sz;
    for (const p of out) { length += Math.hypot(p.x - px, p.z - pz); px = p.x; pz = p.z; }
    return { pts: out, length };
  }
}
