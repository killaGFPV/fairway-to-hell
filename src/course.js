import { makeNoise, mulberry32, rnd, smoothstep, clamp, lerp, TAU } from './util.js';
import { SURF } from './terrain.js';
import { cleanBiome, pickSpecies } from './flora.js';

export const PARS = [4, 3, 5, 4, 4, 3, 4, 5, 4];

/** Wind difficulty: each hole rolls a random strength/direction inside the mode's range (m/s). 'custom' uses per-hole values. */
export const WIND_MODES = [
  { id: 'off', label: 'Off', range: [0, 0], blurb: 'Dead calm' },
  { id: 'breezy', label: 'Breezy', range: [0.5, 4], blurb: '0.5–4 m/s' },
  { id: 'windy', label: 'Windy', range: [3, 8], blurb: '3–8 m/s' },
  { id: 'stormy', label: 'Stormy', range: [6, 13], blurb: '6–13 m/s, heavy gusts' },
  { id: 'gale', label: 'Gale', range: [10, 18], blurb: '10–18 m/s, brutal gusts' },
];
export const HOLE_NAMES = [
  'Ashen Mile', 'Widow\'s Drop', 'The Long Burial', 'Brimstone Bend', 'Cinder Hollow',
  'Charon\'s Chip', 'Gravedigger\'s Dogleg', 'Hellmouth Straight', 'The Nineteenth Pit',
];

// ---- layout generator ---------------------------------------------------------------------------
// Headings: dir = (sin h, cos h). Positive turn bends toward +X, which is LEFT for a golfer facing +Z.
const unit = (x, z) => { const l = Math.hypot(x, z) || 1; return [x / l, z / l]; };

export function pickLayout(rng, par, index) {
  const side = (index % 2 === 0 ? 1 : -1) * (rng() < 0.25 ? -1 : 1);   // alternate left/right with some chaos
  const r = rng();
  let kind;
  if (par === 3) kind = r < 0.45 ? 'straight' : r < 0.7 ? 'sweeper' : 'carry';
  else if (par === 4) kind = index === 0 ? 'dogleg' : r < 0.14 ? 'straight' : r < 0.62 ? 'dogleg' : r < 0.86 ? 'sweeper' : 'scurve';
  else kind = r < 0.08 ? 'straight' : r < 0.38 ? 'dogleg' : r < 0.55 ? 'sweeper' : r < 0.85 ? 'scurve' : 'hook';
  return { kind, side };
}

/** Returns corner points (including tee and green) of the rough centre line plus a human label. */
function layoutPoints(rng, par, kind, side, T) {
  const turns = []; // [legLength, turnAfterLeg]
  let label;
  if (kind === 'straight') { turns.push([T * 0.5, side * rnd(rng, 0.03, 0.12)], [T * 0.5, 0]); label = 'Straight'; }
  else if (kind === 'carry') { turns.push([T * 0.5, side * rnd(rng, 0.05, 0.15)], [T * 0.5, 0]); label = 'Lava Carry'; }
  else if (kind === 'dogleg') {
    const l0 = T * rnd(rng, 0.5, 0.62);
    turns.push([l0, side * rnd(rng, 0.6, 1.15)], [T - l0, 0]);
    label = side > 0 ? 'Dogleg Left' : 'Dogleg Right';
  } else if (kind === 'hook') {
    const l0 = T * rnd(rng, 0.5, 0.58);
    turns.push([l0, side * rnd(rng, 1.3, 1.55)], [T - l0, 0]);
    label = side > 0 ? 'Hook Left' : 'Hook Right';
  } else if (kind === 'scurve') {
    const t1 = side * rnd(rng, 0.6, 0.95), t2 = -t1 + side * rnd(rng, -0.25, 0.1) * -1;
    turns.push([T * 0.34, t1], [T * 0.32, -t1 * rnd(rng, 1.1, 1.5)], [T * 0.34, 0]);
    label = side > 0 ? 'Double Dogleg (L-R)' : 'Double Dogleg (R-L)';
  } else { // sweeper: constant-ish curvature built from many tiny corners
    const total = side * rnd(rng, 0.7, 1.1), n = 8;
    for (let i = 0; i < n; i++) turns.push([T / n, i < n - 1 ? total / (n - 1) : 0]);
    label = side > 0 ? 'Sweeping Left' : 'Sweeping Right';
  }
  const pts = [[0, 0]];
  let h = 0, x = 0, z = 0;
  for (const [len, turn] of turns) {
    x += Math.sin(h) * len; z += Math.cos(h) * len;
    pts.push([x, z]);
    h += turn;
  }
  return { pts, label, sharp: kind === 'dogleg' || kind === 'hook' || kind === 'scurve' };
}

/** Round the corners with quadratic béziers and resample the line at a uniform step. */
function smoothPath(pts, step = 1.5) {
  const dense = [pts[0].slice()];
  const corners = [];
  for (let i = 1; i < pts.length; i++) {
    if (i === pts.length - 1) { dense.push(pts[i].slice()); break; }
    const P = pts[i], A = pts[i - 1], B = pts[i + 1];
    const [ax, az] = unit(P[0] - A[0], P[1] - A[1]), [bx, bz] = unit(B[0] - P[0], B[1] - P[1]);
    const lin = Math.hypot(P[0] - A[0], P[1] - A[1]), lout = Math.hypot(B[0] - P[0], B[1] - P[1]);
    const r = Math.min(Math.max(Math.min(lin, lout) * 0.45, 8), 42);
    const s0 = [P[0] - ax * r, P[1] - az * r], s1 = [P[0] + bx * r, P[1] + bz * r];
    dense.push(s0);
    for (let k = 1; k <= 14; k++) {
      const u = k / 14, w0 = (1 - u) * (1 - u), w1 = 2 * (1 - u) * u, w2 = u * u;
      dense.push([w0 * s0[0] + w1 * P[0] + w2 * s1[0], w0 * s0[1] + w1 * P[1] + w2 * s1[1]]);
    }
    const turn = Math.atan2(ax * bz - az * bx, ax * bx + az * bz);        // signed angle between legs (+ = toward +X)
    const [ix, iz] = unit(bx - ax, bz - az);
    corners.push({ x: P[0], z: P[1], turn: -turn, inx: ix, inz: iz });
  }
  // uniform resample
  const out = [dense[0]];
  let carry = 0;
  for (let i = 1; i < dense.length; i++) {
    let [x0, z0] = dense[i - 1]; const [x1, z1] = dense[i];
    let seg = Math.hypot(x1 - x0, z1 - z0);
    while (carry + seg >= step) {
      const u = (step - carry) / seg;
      x0 += (x1 - x0) * u; z0 += (z1 - z0) * u;
      out.push([x0, z0]);
      seg = Math.hypot(x1 - x0, z1 - z0);
      carry = 0;
    }
    carry += seg;
  }
  out.push(dense[dense.length - 1]);
  return { out, corners };
}

/**
 * Procedurally build one hole.
 * The tee sits at the origin facing +Z; the centre line then curves left/right according to the layout.
 */
export function generateHole(index, seed, cell, opts = {}) {
  // custom-course holes carry their own seed; otherwise the run seed + hole index decide everything
  const hs = opts.seed !== undefined ? opts.seed : seed * 7919 + index * 104729;
  const rng = mulberry32(hs * 7919 + 17 + (opts.seed !== undefined ? 0 : 0));
  const noise = makeNoise((hs * 31 + 3) | 0);
  const par = opts.par ?? PARS[index % PARS.length];
  const T = opts.length ?? (par === 3 ? rnd(rng, 120, 165) : par === 4 ? rnd(rng, 225, 305) : rnd(rng, 345, 420));
  const picked = pickLayout(rng, par, index);
  const kind = opts.kind && opts.kind !== 'random' ? opts.kind : picked.kind;
  const side = opts.side ? opts.side : picked.side;
  const D = { lava: opts.lava ?? 1, bunkers: opts.bunkers ?? 1, trees: opts.trees ?? 1 };
  const biome = cleanBiome(opts.biome);                    // which trees the course grows (flora.js)
  const lay = layoutPoints(rng, par, kind, side, T);
  const { out, corners } = smoothPath(lay.pts, 1.5);
  const NS = out.length - 1;
  const px = new Float32Array(NS + 1), pz = new Float32Array(NS + 1);
  for (let i = 0; i <= NS; i++) { px[i] = out[i][0]; pz[i] = out[i][1]; }
  const L = NS * 1.5;
  const gx = px[NS], gz = pz[NS];

  const baseW = par === 3 ? 11 : 15.5;
  const fairW = (t) => (baseW * (1 - 0.3 * t * t) + 3.2 * noise.noise(t * 7 + 40, 3.3)) * (t < 0.05 ? 1.25 : 1);

  // ---- grid extents ------------------------------------------------------------------------
  let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
  for (let i = 0; i <= NS; i++) { minX = Math.min(minX, px[i]); maxX = Math.max(maxX, px[i]); minZ = Math.min(minZ, pz[i]); maxZ = Math.max(maxZ, pz[i]); }
  const pad = 46;
  const ox = Math.floor((minX - pad) / cell) * cell, oz = Math.floor((Math.min(minZ, 0) - 34) / cell) * cell;
  const wX = maxX + pad - ox, wZ = maxZ + 50 - oz;
  const nx = Math.ceil(wX / cell), nz = Math.ceil(wZ / cell);
  // ---- coarse distance-to-centreline field --------------------------------------------------
  // Both the coarse fields and the noise lattice below sit on a FIXED world grid (not on the voxel grid), so the same
  // hole is the same hole at every quality setting: players on different presets share one course (multiplayer).
  const CS = 2;
  const cox = Math.floor(ox / CS) * CS, coz = Math.floor(oz / CS) * CS;
  const cnx = Math.ceil((ox + nx * cell - cox) / CS) + 2, cnz = Math.ceil((oz + nz * cell - coz) / CS) + 2;
  const cd = new Float32Array(cnx * cnz), ct = new Float32Array(cnx * cnz);
  for (let cj = 0; cj < cnz; cj++) {
    const z = coz + cj * CS;
    for (let ci = 0; ci < cnx; ci++) {
      const x = cox + ci * CS;
      let best = 1e9, bt = 0;
      for (let s = 0; s < NS; s++) {
        const ax = px[s], az = pz[s], bx = px[s + 1] - ax, bz = pz[s + 1] - az;
        const l2 = bx * bx + bz * bz;
        let u = ((x - ax) * bx + (z - az) * bz) / l2;
        u = u < 0 ? 0 : u > 1 ? 1 : u;
        const dx = x - (ax + bx * u), dz = z - (az + bz * u);
        const d2 = dx * dx + dz * dz;
        if (d2 < best) { best = d2; bt = (s + u) / NS; }
      }
      cd[cj * cnx + ci] = Math.sqrt(best);
      ct[cj * cnx + ci] = bt;
    }
  }
  const sampleCoarse = (arr, x, z) => {
    const u = (x - cox) / CS, v = (z - coz) / CS;
    const i0 = Math.min(cnx - 2, Math.max(0, Math.floor(u))), j0 = Math.min(cnz - 2, Math.max(0, Math.floor(v)));
    const fx = clamp(u - i0, 0, 1), fz = clamp(v - j0, 0, 1);
    const a = arr[j0 * cnx + i0], b = arr[j0 * cnx + i0 + 1], c = arr[(j0 + 1) * cnx + i0], d = arr[(j0 + 1) * cnx + i0 + 1];
    return (a * (1 - fx) + b * fx) * (1 - fz) + (c * (1 - fx) + d * fx) * fz;
  };

  // ---- features ----------------------------------------------------------------------------
  const pathAt = (t) => {
    const f = clamp(t, 0, 1) * NS, i = Math.min(NS - 1, Math.floor(f)), u = f - i;
    const x = lerp(px[i], px[i + 1], u), z = lerp(pz[i], pz[i + 1], u);
    const tx = px[i + 1] - px[i], tz = pz[i + 1] - pz[i], tl = Math.hypot(tx, tz) || 1;
    return { x, z, tx: tx / tl, tz: tz / tl };
  };

  const greenR = rnd(rng, 13, 17);
  const gAng = rnd(rng, 0, TAU);
  const greenShape = (x, z) => {
    const a = Math.atan2(z - gz, x - gx);
    const r = greenR * (1 + 0.2 * noise.noise(Math.cos(a) * 1.3 + 11, Math.sin(a) * 1.3 + 7));
    return Math.hypot(x - gx, z - gz) / r;
  };

  const bunkers = []; // {x,z,a,b,rot}
  const nFair = Math.round((par === 3 ? 1 : 1 + Math.floor(rng() * 3)) * D.bunkers);
  for (let i = 0; i < nFair; i++) {
    const t = rnd(rng, 0.38, 0.82), p = pathAt(t), side = rng() < 0.5 ? -1 : 1;
    const off = side * (fairW(t) * rnd(rng, 0.8, 1.05) + rnd(rng, 1, 3));
    const a = rnd(rng, 4, 7.5);
    bunkers.push({ x: p.x - p.tz * off, z: p.z + p.tx * off, a, b: a * rnd(rng, 0.45, 0.8), rot: Math.atan2(p.tz, p.tx) });
  }
  const nGreen = Math.round((2 + Math.floor(rng() * 3)) * D.bunkers);
  for (let i = 0; i < nGreen; i++) {
    const ang = gAng + (i / nGreen) * TAU + rnd(rng, -0.4, 0.4);
    const dist = greenR + rnd(rng, 2.5, 5);
    const a = rnd(rng, 3.5, 6);
    bunkers.push({ x: gx + Math.cos(ang) * dist, z: gz + Math.sin(ang) * dist, a, b: a * rnd(rng, 0.5, 0.85), rot: ang + Math.PI / 2 });
  }

  const ponds = []; // lava ponds {x,z,r}
  const nLava = Math.round((par === 3 ? 1 + Math.floor(rng() * 2) : 1 + Math.floor(rng() * 3)) * D.lava);
  for (let i = 0; i < nLava; i++) {
    const t = rnd(rng, 0.25, 0.92), p = pathAt(t), side = rng() < 0.5 ? -1 : 1;
    const r = rnd(rng, 6, 12);
    const off = side * (fairW(t) + rnd(rng, 4, 13) + r * 0.4);
    const x = p.x - p.tz * off, z = p.z + p.tx * off;
    if (Math.hypot(x - gx, z - gz) < greenR + r + 6) continue;
    ponds.push({ x, z, r });
  }

  // nearest centre-line sample (used to place corner features)
  const nearestIdx = (x, z) => { let bi = 0, bd = 1e12; for (let i = 0; i <= NS; i++) { const d = (px[i] - x) ** 2 + (pz[i] - z) ** 2; if (d < bd) { bd = d; bi = i; } } return bi; };

  // dogleg guards: lava on the inside of the bend punishes cutting the corner; bunkers sit on the outside of the turn
  const guards = [];
  for (const c of corners) {
    if (Math.abs(c.turn) < 0.5) continue;
    const qi = nearestIdx(c.x, c.z), t = qi / NS, w = fairW(t);
    const r = rnd(rng, 8, 12), off = w + rnd(rng, 10, 15) + r * 0.3;
    const pond = { x: px[qi] + c.inx * off, z: pz[qi] + c.inz * off, r };
    if (D.lava > 0.01 && Math.hypot(pond.x - gx, pond.z - gz) > greenR + r + 12) ponds.push(pond);
    const a = rnd(rng, 5, 7.5);
    if (D.bunkers > 0.01) bunkers.push({ x: px[qi] - c.inx * (w + 2), z: pz[qi] - c.inz * (w + 2), a, b: a * rnd(rng, 0.5, 0.8), rot: Math.atan2(c.inz, c.inx) + Math.PI / 2 });
    guards.push({ x: px[qi], z: pz[qi], inx: c.inx, inz: c.inz, w });
  }
  // driver landing-zone bunkers
  if (par > 3 && L > 240 && D.bunkers > 0.01) {
    for (const s of [rnd(rng, 190, 215), rnd(rng, 220, 245)]) {
      const t = Math.min(0.9, s / L), p = pathAt(t), sd = rng() < 0.5 ? -1 : 1;
      const off = sd * (fairW(t) * rnd(rng, 0.85, 1.1) + 2), a = rnd(rng, 4, 6.5);
      bunkers.push({ x: p.x - p.tz * off, z: p.z + p.tx * off, a, b: a * rnd(rng, 0.45, 0.8), rot: Math.atan2(p.tz, p.tx) });
    }
  }
  // par-3 "lava carry": a pond straddling the fairway in front of the green
  if (kind === 'carry' && D.lava > 0.01) {
    const t = 0.56, p = pathAt(t);
    ponds.unshift({ x: p.x, z: p.z, r: rnd(rng, 11, 15) });
  }
  // green contour: tilt + a few swells
  const tiltA = rnd(rng, 0, TAU), tilt = rnd(rng, 0.018, 0.04);
  const swells = [];
  for (let i = 0; i < 3; i++) swells.push({ x: gx + rnd(rng, -greenR, greenR) * 0.7, z: gz + rnd(rng, -greenR, greenR) * 0.7, s: rnd(rng, 3.5, 6.5), a: rnd(rng, -0.55, 0.55) });

  const cupAng = rnd(rng, 0, TAU), cupR = greenR * rnd(rng, 0.25, 0.55);
  const cup = { x: gx + Math.cos(cupAng) * cupR, z: gz + Math.sin(cupAng) * cupR };

  // ---- fill grid ---------------------------------------------------------------------------
  const heights = new Float32Array(nx * nz);
  const surf = new Uint8Array(nx * nz);
  // Smooth noise fields are sampled on a coarser lattice (0.5 m) and interpolated: ~4x cheaper at fine cell sizes.
  const LS = 0.5;
  const lox = Math.floor(ox / LS) * LS, loz = Math.floor(oz / LS) * LS;
  const lnx = Math.ceil((ox + nx * cell - lox) / LS) + 2, lnz = Math.ceil((oz + nz * cell - loz) / LS) + 2;
  const mkLat = (fn) => {
    const a = new Float32Array(lnx * lnz);
    for (let j = 0; j < lnz; j++) for (let i = 0; i < lnx; i++) a[j * lnx + i] = fn(lox + i * LS, loz + j * LS);
    return a;
  };
  const cs = (a, x, z) => {
    const u = (x - lox) / LS, v = (z - loz) / LS;
    const i0 = Math.min(lnx - 2, Math.max(0, Math.floor(u))), j0 = Math.min(lnz - 2, Math.max(0, Math.floor(v)));
    const fx = u - i0, fz = v - j0;
    const p = a[j0 * lnx + i0], q = a[j0 * lnx + i0 + 1], r = a[(j0 + 1) * lnx + i0], s = a[(j0 + 1) * lnx + i0 + 1];
    return (p * (1 - fx) + q * fx) * (1 - fz) + (r * (1 - fx) + s * fx) * fz;
  };
  const baseAt = (x, z) => noise.fbm(x * 0.009 + 7, z * 0.009, 4) * 5.2 + noise.fbm(x * 0.03 + 1, z * 0.03, 3) * 0.9;
  const C_ROLL = mkLat((x, z) => baseAt(x, z) * 0.55);
  const C_WOB = mkLat((x, z) => noise.fbm(x * 0.07 + 3, z * 0.07 + 9, 2) * 6);
  const C_WASTE = mkLat((x, z) => Math.pow(noise.ridged(x * 0.017 + 21, z * 0.017 + 5, 5), 2.2) * 26 - 4 + noise.fbm(x * 0.09, z * 0.09, 2) * 2.2);
  const C_RIVER = mkLat((x, z) => Math.abs(noise.fbm(x * 0.011 + 90, z * 0.011 + 33, 3)));
  const gh = baseAt(gx, gz) * 0.55 + 0.35;
  const fairTab = new Float32Array(NS + 1);
  for (let i = 0; i <= NS; i++) fairTab[i] = fairW(i / NS);
  for (const b of bunkers) { b.c = Math.cos(b.rot); b.sn = Math.sin(b.rot); b.R2 = (Math.max(b.a, b.b) * 1.1) ** 2; }
  const teeH = 0.4;
  for (let j = 0; j < nz; j++) {
    const z = oz + (j + 0.5) * cell;
    for (let i = 0; i < nx; i++) {
      const x = ox + (i + 0.5) * cell;
      const idx = j * nx + i;
      const d0 = sampleCoarse(cd, x, z), t = sampleCoarse(ct, x, z);
      const wob = cs(C_WOB, x, z);
      const dd = d0 + wob;
      const w = fairTab[Math.min(NS, Math.round(t * NS))];

      // base height: gentle rolling lush corridor, jagged hell wasteland beyond
      const rolling = cs(C_ROLL, x, z);
      const m = smoothstep(w + 6, w + 40, d0);
      let h = rolling;
      if (m > 0) {
        const waste = cs(C_WASTE, x, z);
        h = lerp(rolling, rolling + waste, m);
      }

      // tee flattening
      const td = Math.hypot(x, (z - 1) * 0.8);
      h = lerp(teeH, h, smoothstep(7, 17, td));
      // green plateau
      const gd = Math.hypot(x - gx, z - gz);
      const gm = 1 - smoothstep(greenR + 1, greenR + 11, gd);
      if (gm > 0) {
        let target = gh + (Math.cos(tiltA) * (x - gx) + Math.sin(tiltA) * (z - gz)) * tilt;
        for (const s of swells) target += s.a * Math.exp(-((x - s.x) ** 2 + (z - s.z) ** 2) / (2 * s.s * s.s));
        h = lerp(h, target, gm);
      }

      // surfaces
      let s;
      if (dd < w) s = SURF.FAIRWAY;
      else if (dd < w + 5.5) s = SURF.ROUGH;
      else if (dd < w + 19) s = SURF.DEEP;
      else s = SURF.ROCK;
      const gs = gd < greenR * 1.6 ? greenShape(x, z) : 9;
      if (gs < 1) s = SURF.GREEN;
      else if (gs < 1 + 2.8 / greenR) s = SURF.FRINGE;
      if (Math.abs(x) < 5.5 && z > -4 && z < 5) s = SURF.TEE;

      // bunkers
      if (s !== SURF.GREEN && s !== SURF.TEE) {
        for (const b of bunkers) {
          const dx = x - b.x, dz = z - b.z;
          if (dx * dx + dz * dz > b.R2) continue;
          const c = b.c, sn = b.sn;
          const lx = (dx * c + dz * sn) / b.a, lz = (-dx * sn + dz * c) / b.b;
          const q = lx * lx + lz * lz;
          if (q < 1.15) {
            h -= 0.75 * (1 - Math.min(1, q)) ** 0.7 + 0.1;
            if (q < 1) s = SURF.SAND;
          }
        }
      }
      // lava
      for (const p of ponds) {
        const px_ = x - p.x, pz_ = z - p.z;
        if (px_ * px_ + pz_ * pz_ > p.r * p.r * 1.7) continue;
        const pd = 1 - Math.hypot(x - p.x, z - p.z) / (p.r * (1 + 0.25 * noise.noise(x * 0.12, z * 0.12)));
        if (pd > 0) {
          h -= 1.6 * smoothstep(0, 0.28, pd);
          if (pd > 0.1) s = SURF.LAVA;
        }
      }
      // wasteland lava rivers
      if (d0 > w + 24) {
        const rv = cs(C_RIVER, x, z);
        if (rv < 0.022) { s = SURF.LAVA; h -= 1.6; }
        else if (rv < 0.034) h -= 0.5;
      }
      // the world falls away into a lava abyss around the playable area
      const edge = Math.min(x - ox, ox + nx * cell - x, z - oz, oz + nz * cell - z);
      if (edge < 14) {
        const q = 1 - smoothstep(0, 14, edge);
        h -= 24 * q * q;
        if (edge < 11 && s !== SURF.LAVA) s = SURF.ROCK;
      }
      heights[idx] = h;
      surf[idx] = s;
    }
  }

  // ---- props -------------------------------------------------------------------------------
  const props = [];
  const occ = new Map();
  const okSpot = (x, z, r) => {
    const ci = Math.floor(x / 4), cj = Math.floor(z / 4), n = Math.ceil(r / 4);
    for (let a = -n; a <= n; a++) for (let b = -n; b <= n; b++) {
      const o = occ.get((ci + a) * 4096 + (cj + b));
      if (o) for (const q of o) if (Math.hypot(q.x - x, q.z - z) < r + q.r) return false;
    }
    return true;
  };
  const claim = (x, z, r) => {
    const k = Math.floor(x / 4) * 4096 + Math.floor(z / 4);
    let a = occ.get(k); if (!a) occ.set(k, (a = []));
    a.push({ x, z, r });
  };
  const colAt = (x, z) => {
    const i = clamp(Math.floor((x - ox) / cell), 0, nx - 1), j = clamp(Math.floor((z - oz) / cell), 0, nz - 1);
    return j * nx + i;
  };
  const dAt = (x, z) => sampleCoarse(cd, x, z);
  const tAt = (x, z) => sampleCoarse(ct, x, z);
  claim(cup.x, cup.z, 3); claim(0, 0, 8); claim(gx, gz, greenR * 0.9);
  // Every candidate spot is drawn from its own hashed stream (not one shared stream), so a spot accepted on one voxel
  // resolution and rejected on another cannot shift every prop placed after it: players on different presets get the same trees.
  let scatterCalls = 0;
  const bx0 = minX - pad, bz0 = Math.min(minZ, 0) - 34, bW = maxX + pad - bx0, bH = maxZ + 50 - bz0;   // the same area at every resolution (the grid is rounded to whole voxels)
  const scatter = (type, count, tries, rMin, scaleRange, test) => {
    let placed = 0;
    const call = scatterCalls++;
    for (let a = 0; a < tries && placed < count; a++) {
      const pr = mulberry32(Math.imul(hs ^ Math.imul(call + 1, 0x9e3779b1), 0x85ebca6b) ^ Math.imul(a + 1, 0xc2b2ae35));
      const x = bx0 + 18 + pr() * (bW - 36), z = bz0 + 18 + pr() * (bH - 36);
      const idx = colAt(x, z), s = surf[idx];
      if (!test(x, z, s, dAt(x, z), fairW(tAt(x, z)))) continue;
      if (!okSpot(x, z, rMin)) continue;
      claim(x, z, rMin);
      const p = { type, x, z, y: heights[idx], rot: pr() * TAU, scale: rnd(pr, scaleRange[0], scaleRange[1]), variant: Math.floor(pr() * 3) };
      if (type === 'treeLush') p.species = pickSpecies(biome, pr());           // (the last draw of the spot's stream: nothing else moves with the biome)
      props.push(p);
      placed++;
    }
  };
  const lushN = Math.round(L * 0.33 * D.trees);
  scatter('treeLush', lushN, lushN * 40, 5, [0.85, 1.35], (x, z, s, d, w) => (s === SURF.ROUGH || s === SURF.DEEP) && d > w + 3.5 && d < w + 17 && z > 14);
  for (const g of guards) {
    scatter('treeLush', Math.round(26 * D.trees), 600, 4.5, [0.9, 1.4], (x, z, s, d, w) => (s === SURF.ROUGH || s === SURF.DEEP) && d > w + 2.5 && Math.hypot(x - g.x, z - g.z) < 40 && (x - g.x) * g.inx + (z - g.z) * g.inz > 6);
    scatter('treeDead', Math.round(10 * D.trees), 300, 4.5, [0.9, 1.4], (x, z, s, d, w) => (s === SURF.DEEP || s === SURF.ROCK) && Math.hypot(x - g.x, z - g.z) < 46 && (x - g.x) * g.inx + (z - g.z) * g.inz > 10);
  }
  scatter('treeDead', Math.round(L * 0.35 * D.trees), L * 40, 5, [0.8, 1.4], (x, z, s, d, w) => (s === SURF.DEEP || s === SURF.ROCK) && d > w + 12);
  scatter('tomb', Math.round(L * 0.1), L * 30, 3, [0.8, 1.3], (x, z, s, d, w) => (s === SURF.DEEP || s === SURF.ROUGH || s === SURF.ROCK) && d > w + 5);
  scatter('spike', Math.round(L * 0.28), L * 40, 3, [0.7, 2.0], (x, z, s, d, w) => s === SURF.ROCK && d > w + 22);
  scatter('ruin', 6, 400, 8, [0.9, 1.5], (x, z, s, d, w) => s === SURF.ROCK && d > w + 30);
  scatter('cart', 3, 300, 5, [1, 1], (x, z, s, d, w) => (s === SURF.DEEP || s === SURF.ROUGH) && d > w + 6 && d < w + 20);
  scatter('bones', Math.round(L * 0.12), L * 30, 2, [0.8, 1.4], (x, z, s, d, w) => s !== SURF.LAVA && s !== SURF.SAND && s !== SURF.GREEN && d > w);
  // torches flank the tee and green
  for (const [tx, tz] of [[-7, 0], [7, 0], [-7, -5], [7, -5]]) props.push({ type: 'torch', x: tx, z: tz, y: heights[colAt(tx, tz)], rot: 0, scale: 1, variant: 0 });
  for (let i = 0; i < 4; i++) {
    const a = gAng + i * (TAU / 4) + 0.7, tx = gx + Math.cos(a) * (greenR + 6.5), tz = gz + Math.sin(a) * (greenR + 6.5);
    if (surf[colAt(tx, tz)] === SURF.LAVA || surf[colAt(tx, tz)] === SURF.SAND) continue;
    props.push({ type: 'torch', x: tx, z: tz, y: heights[colAt(tx, tz)], rot: 0, scale: 1, variant: 0 });
  }

  // ---- wind: base strength by difficulty mode, plus per-hole gustiness / direction drift ---------
  const windMode = opts.windMode ?? 'breezy';
  const wm = WIND_MODES.find((w) => w.id === windMode);
  const wrng = mulberry32((hs * 7919 + 4242) | 0);     // wind has its own stream, independent of the voxel grid
  let windSpeed;
  if (windMode === 'off') windSpeed = 0;
  else if (windMode === 'custom') windSpeed = (opts.wind ?? 3) * rnd(wrng, 0.55, 1);
  else windSpeed = rnd(wrng, (wm || WIND_MODES[1]).range[0], (wm || WIND_MODES[1]).range[1]);
  const windAng = rnd(wrng, 0, TAU);
  const windy = windMode === 'stormy' || windMode === 'gale';
  const gust = windMode === 'off' ? 0 : rnd(wrng, 0.12, 0.4) * (windy ? 1.3 : 1);
  const swirl = windMode === 'off' ? 0 : rnd(wrng, 0.05, 0.35);
  const windPh = [rnd(wrng, 0, TAU), rnd(wrng, 0, TAU), rnd(wrng, 0, TAU)];

  return {
    index, par, length: L, name: opts.name || HOLE_NAMES[index % HOLE_NAMES.length], layout: lay.label, kind, corners, fairW,
    pathDist: (x, z) => { let bd = 1e12; for (let i = 0; i <= NS; i += 2) { const d = (px[i] - x) ** 2 + (pz[i] - z) ** 2; if (d < bd) bd = d; } return Math.sqrt(bd); },
    tee: { x: 0, z: 0 }, green: { x: gx, z: gz, r: greenR }, cup,
    wind: { x: Math.sin(windAng) * windSpeed, z: Math.cos(windAng) * windSpeed, speed: windSpeed, angle: windAng, gust, swirl, ph: windPh, mode: windMode },
    path: { px, pz, NS },
    bunkers, ponds, props,
    terrain: { nx, nz, cell, ox, oz, heights, surf, vstep: 0.0625 },
  };
}







