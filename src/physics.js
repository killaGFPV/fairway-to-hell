import * as THREE from 'three';
import { clamp } from './util.js';
import { SURF, SURF_PROPS } from './terrain.js';

export const BALL_R = 0.09;        // collision radius (still ~2x real life so the ball reads on screen)
const R_REAL = 0.0214;             // real radius used for spin/contact maths
const G = 9.81;
const K_DRAG = 0.0048;             // 0.5*rho*Cd*A/m for a golf ball
const K_LIFT = 0.0192;             // K_DRAG / Cd
const SUB = 1 / 240;
const RPM = 0.10472;

// Extra horizontal speed lost on impact per surface (plugging / sand / long grass).
const PLUG = [0.12, 0.35, 0.5, 0.7, 0.02, 0.08, 0.1, 1, 0.55, 0.15, 0.3];

// dur = how many creature hits a club survives when used to bash (the putter is sturdy and never breaks).
export const CLUBS = [
  { id: 'DR', name: 'Driver', speed: 66, launch: 11, spin: 2500, disp: 1.0, dur: 8 },
  { id: '3W', name: '3 Wood', speed: 60, launch: 13, spin: 3300, disp: 0.95, dur: 9 },
  { id: '5I', name: '5 Iron', speed: 52, launch: 16, spin: 5000, disp: 0.85, dur: 11 },
  { id: '7I', name: '7 Iron', speed: 46, launch: 21, spin: 6400, disp: 0.8, dur: 12 },
  { id: '9I', name: '9 Iron', speed: 40, launch: 26, spin: 7600, disp: 0.75, dur: 14 },
  { id: 'PW', name: 'Pitching Wedge', speed: 34, launch: 32, spin: 8800, disp: 0.7, dur: 15 },
  { id: 'SW', name: 'Sand Wedge', speed: 28, launch: 40, spin: 9500, disp: 0.7, dur: 17 },
  { id: 'PT', name: 'Putter', speed: 7.2, launch: 0, spin: 0, disp: 0.25, putter: true },
];

/** Spatial hash of static colliders (tree trunks, tombstones, canopy damping volumes). */
export class Colliders {
  constructor(cell = 8) { this.cell = cell; this.map = new Map(); this.all = []; }
  _k(i, j) { return i * 73856093 ^ j * 19349663; }
  add(c) {
    this.all.push(c);
    const i = Math.floor(c.x / this.cell), j = Math.floor(c.z / this.cell);
    const k = this._k(i, j);
    let a = this.map.get(k);
    if (!a) this.map.set(k, (a = []));
    a.push(c);
  }
  near(x, z, out) {
    out.length = 0;
    const i = Math.floor(x / this.cell), j = Math.floor(z / this.cell);
    for (let a = -1; a <= 1; a++)
      for (let b = -1; b <= 1; b++) {
        const arr = this.map.get(this._k(i + a, j + b));
        if (arr) for (const c of arr) out.push(c);
      }
    return out;
  }
}

const N = new THREE.Vector3();
const nearList = [];
const _fl = new THREE.Vector3();

/**
 * The flag pin as the ball sees it (`world.pin`): { x, z, y0, h, r, flag: { inv: Matrix4, x0, x1, y0, y1, t } }.
 *   pole   a thin vertical cylinder at the cup. It is flexible: a ball that hits it loses most of its speed (restitution 0.3), so a slow shot
 *          drops straight down into the cup, a fast one is knocked away.
 *   cloth  a thin rectangle in the flag's own space (`inv` maps world -> flag space, kept up to date as the flag streams in the wind or
 *          hangs limp). A ball passing through it is slowed to half.
 */
export function pinCollide(ball, pin, ev, now) {
  const p = ball.pos, v = ball.vel;
  const dx = p.x - pin.x, dz = p.z - pin.z, d = Math.hypot(dx, dz);
  const rr = pin.r + BALL_R;
  if (d < rr && p.y > pin.y0 - 0.15 && p.y < pin.y0 + pin.h) {
    const nx = dx / (d || 1), nz = dz / (d || 1);
    p.x = pin.x + nx * rr; p.z = pin.z + nz * rr;
    const vn = v.x * nx + v.z * nz;
    if (vn < 0) {
      const sp = Math.hypot(v.x, v.z);
      v.x -= (1 + 0.3) * vn * nx; v.z -= (1 + 0.3) * vn * nz;       // a flexing stick: most of the energy is absorbed
      v.x *= 0.85; v.z *= 0.85;
      if (sp > 1.5) ev.push({ t: 'pin', speed: sp, x: p.x, y: p.y, z: p.z });
    }
  }
  const f = pin.flag;
  if (f && d < 1.7 && now - ball.lastFlag > 0.3) {
    _fl.copy(p).applyMatrix4(f.inv);                                      // the ball in the flag's own space (origin at the pole top, +x along the cloth)
    if (_fl.x > f.x0 - BALL_R && _fl.x < f.x1 && _fl.y > f.y0 - BALL_R && _fl.y < f.y1 + BALL_R && Math.abs(_fl.z) < f.t + BALL_R) {
      const sp = v.length();
      v.multiplyScalar(0.5);
      ball.lastFlag = now;
      if (sp > 2) ev.push({ t: 'flag', speed: sp, x: p.x, y: p.y, z: p.z });
    }
  }
}

export class Ball {
  constructor() {
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.spin = new THREE.Vector3();
    this.state = 'rest';        // 'flight' | 'rest' | 'holed' | 'lava' | 'oob'
    this.grounded = false;
    this.restTimer = 0;
    this.flightTime = 0;
    this.anchor = false;        // Anchor Ball: dead stop on first impact
    this.bounces = 0;
    this.lastCanopy = 0;
    this.lastFlag = -9;
    this.subDt = SUB;           // integration step; planners use a coarser one (2x cheaper) for what-if simulations
  }
  get speed() { return this.vel.length(); }

  place(x, y, z) {
    this.pos.set(x, y, z); this.vel.set(0, 0, 0); this.spin.set(0, 0, 0);
    this.state = 'rest'; this.grounded = false; this.restTimer = 0; this.flightTime = 0; this.bounces = 0;
  }
  launch(vel, spin) {
    this.vel.copy(vel); this.spin.copy(spin);
    this.state = 'flight'; this.grounded = false; this.restTimer = 0; this.flightTime = 0; this.bounces = 0; this.lastFlag = -9;
  }

  /** Advance by dt seconds using fixed sub-steps. Returns array of events. */
  update(dt, W, ev = []) {
    ev.length = 0;
    if (this.state !== 'flight') return ev;
    let steps = Math.min(24, Math.ceil(dt / this.subDt));
    const h = dt / steps;
    while (steps-- > 0 && this.state === 'flight') this.substep(h, W, ev);
    return ev;
  }

  substep(dt, W, ev) {
    const p = this.pos, v = this.vel, w = this.spin, T = W.terrain;
    this.flightTime += dt;

    // --- aerodynamics
    const rx = v.x - W.wind.x, ry = v.y, rz = v.z - W.wind.z;
    const sp = Math.sqrt(rx * rx + ry * ry + rz * rz);
    if (!this.grounded && sp > 0.05) {
      const kd = K_DRAG * sp * dt;
      v.x -= rx * kd; v.y -= ry * kd; v.z -= rz * kd;
      const wm = Math.sqrt(w.x * w.x + w.y * w.y + w.z * w.z);
      if (wm > 5) {
        const cx = w.y * rz - w.z * ry, cy = w.z * rx - w.x * rz, cz = w.x * ry - w.y * rx;
        const cm = Math.sqrt(cx * cx + cy * cy + cz * cz);
        if (cm > 1e-6) {
          const S = (R_REAL * wm) / sp;
          const a = (K_LIFT * Math.min(0.3, 1.6 * S) * sp * sp * dt) / cm;
          v.x += cx * a; v.y += cy * a; v.z += cz * a;
        }
        const dec = 1 - 0.04 * dt;
        w.x *= dec; w.y *= dec; w.z *= dec;
      }
    }
    v.y -= G * dt;
    p.x += v.x * dt; p.y += v.y * dt; p.z += v.z * dt;
    this.grounded = false;

    // --- bounds
    if (!T.inBounds(p.x, p.z) || p.y < -40) { this.state = 'oob'; ev.push({ t: 'oob' }); return; }

    // --- static colliders (trunks bounce, canopies drag)
    W.colliders.near(p.x, p.z, nearList);
    for (const c of nearList) {
      if (c.kind === 'trunk') {
        const dx = p.x - c.x, dz = p.z - c.z, d = Math.hypot(dx, dz), rr = c.r + BALL_R;
        if (d < rr && p.y < c.y + c.h && p.y > c.y - 0.5) {
          const nx = dx / (d || 1), nz = dz / (d || 1);
          p.x = c.x + nx * rr; p.z = c.z + nz * rr;
          const vn = v.x * nx + v.z * nz;
          if (vn < 0) {
            const sp2 = Math.hypot(v.x, v.z);
            v.x -= 1.45 * vn * nx; v.z -= 1.45 * vn * nz;
            v.x *= 0.7; v.z *= 0.7;
            if (sp2 > 3) ev.push({ t: 'tree', speed: sp2, x: p.x, y: p.y, z: p.z });
          }
        }
      } else if (c.kind === 'canopy') {
        const dx = p.x - c.x, dy = (p.y - c.y) * (c.ry ? c.r / c.ry : 1), dz = p.z - c.z;          // a ball, or a spheroid: horizontal radius r, vertical radius ry
        if (dx * dx + dy * dy + dz * dz < c.r * c.r) {
          const k = Math.max(0, 1 - 2.6 * dt);
          v.x *= k; v.z *= k; v.y *= 1 - 1.2 * dt; v.y -= 4 * dt;
          if (this.flightTime - this.lastCanopy > 0.6 && v.length() > 4) {
            ev.push({ t: 'leaves', x: p.x, y: p.y, z: p.z });
          }
          this.lastCanopy = this.flightTime;
        }
      }
    }

    // --- the flag pin: pole and cloth
    if (W.pin) pinCollide(this, W.pin, ev, this.flightTime);

    // --- enemies
    if (W.enemies) {
      for (const e of W.enemies) {
        if (!e.alive || e.hp <= 0 || (e.ballCd && W.time < e.ballCd)) continue;
        const dx = p.x - e.pos.x, dz = p.z - e.pos.z, d = Math.hypot(dx, dz), rr = e.radius + BALL_R;
        if (d < rr && p.y < e.pos.y + e.height + BALL_R && p.y > e.pos.y - BALL_R) {
          const spd = v.length();
          if (spd > 1.2) {
            const nx = dx / (d || 1), nz = dz / (d || 1);
            const vn = v.x * nx + v.z * nz;
            if (vn < 0) { v.x -= 1.3 * vn * nx; v.z -= 1.3 * vn * nz; }
            v.multiplyScalar(0.72);
            p.x = e.pos.x + nx * rr; p.z = e.pos.z + nz * rr;
            e.ballCd = W.time + 0.25;
            ev.push({ t: 'hitEnemy', enemy: e, speed: spd, x: p.x, y: p.y, z: p.z, dirx: v.x, dirz: v.z });
          }
        }
      }
    }

    // --- mini-putt obstacles
    if (W.obstacles) for (const ob of W.obstacles) ob.collide(this, dt, ev, W);

    // --- ground
    const h = T.heightAt(p.x, p.z);
    const pen = h + BALL_R - p.y;
    if (pen > 0) {
      T.normalAt(p.x, p.z, N);
      const d = pen * N.y;
      p.x += N.x * d; p.y += N.y * d; p.z += N.z * d;
      const surf = T.surfaceAt(p.x, p.z);
      if (surf === SURF.LAVA) { this.state = 'lava'; ev.push({ t: 'lava' }); return; }
      const sp_ = (T.props || SURF_PROPS)[surf];                  // a hole's own green and fairway speeds (see speeds.js), else the defaults
      const vn = v.x * N.x + v.y * N.y + v.z * N.z;
      if (vn < 0) {
        if (-vn > 1.6) this.bounce(vn, surf, sp_, ev, W);
        else this.roll(vn, surf, sp_, dt);
      } else this.grounded = true;
    }

    // --- cup
    const cup = W.cup;
    if (cup && this.state === 'flight') {
      const dx = p.x - cup.x, dz = p.z - cup.z, dd = Math.hypot(dx, dz);
      const sp3 = v.length();
      if (dd < 0.275 && p.y < h + BALL_R + 0.3 && sp3 < 7.5) {
        this.state = 'holed';
        ev.push({ t: 'holed', speed: sp3 });
        return;
      }
      // gentle funnel when slow near the lip
      if (dd < 0.55 && this.grounded && sp3 < 1.6) {
        const f = 2.4 * dt / (dd + 0.03);
        v.x -= (dx / (dd || 1)) * f; v.z -= (dz / (dd || 1)) * f;
      }
    }

    // --- rest
    if (this.grounded && v.lengthSq() < 0.0225) {
      this.restTimer += dt;
      if (this.restTimer > 0.45) {
        this.state = 'rest'; v.set(0, 0, 0); w.set(0, 0, 0);
        ev.push({ t: 'rest' });
      }
    } else this.restTimer = 0;
    if (this.flightTime > 40) { this.state = 'rest'; v.set(0, 0, 0); ev.push({ t: 'rest' }); }
  }

  bounce(vn, surf, props, ev, W) {
    const v = this.vel, w = this.spin;
    this.bounces++;
    const impact = -vn;
    let e = props.e * (impact > 20 ? 0.8 : 1);
    if (this.anchor) { e = 0; }
    // tangential velocity + contact-point velocity from spin
    const tx = v.x - N.x * vn, ty = v.y - N.y * vn, tz = v.z - N.z * vn;
    // contact velocity = vt - (w x n) * R
    const wxn_x = w.y * N.z - w.z * N.y, wxn_y = w.z * N.x - w.x * N.z, wxn_z = w.x * N.y - w.y * N.x;
    let cx = tx - wxn_x * R_REAL, cy = ty - wxn_y * R_REAL, cz = tz - wxn_z * R_REAL;
    const cm = Math.sqrt(cx * cx + cy * cy + cz * cz);
    const jn = (1 + e) * impact;
    let ntx = tx, nty = ty, ntz = tz;
    if (cm > 1e-4) {
      cx /= cm; cy /= cm; cz /= cm;
      const jt = Math.min(props.mu * jn, (2 / 7) * cm);
      ntx -= cx * jt; nty -= cy * jt; ntz -= cz * jt;
      // spin change: dw = 2.5/R * jt * (n x dir)
      const k = (2.5 / R_REAL) * jt;
      w.x += k * (N.y * cz - N.z * cy);
      w.y += k * (N.z * cx - N.x * cz);
      w.z += k * (N.x * cy - N.y * cx);
    }
    const plug = this.anchor ? 0.97 : PLUG[surf] * clamp(impact / 12, 0.35, 1);
    ntx *= 1 - plug; nty *= 1 - plug; ntz *= 1 - plug;
    v.set(ntx + N.x * e * impact, nty + N.y * e * impact, ntz + N.z * e * impact);
    if (this.anchor) { w.set(0, 0, 0); this.anchor = false; }
    ev.push({ t: 'bounce', speed: impact, surf, x: this.pos.x, y: this.pos.y, z: this.pos.z, nx: N.x, ny: N.y, nz: N.z });
  }

  roll(vn, surf, props, dt) {
    const v = this.vel, w = this.spin;
    v.x -= N.x * vn; v.y -= N.y * vn; v.z -= N.z * vn;
    const s = v.length();
    const dec = props.roll * G * dt;
    if (s <= dec) v.set(0, 0, 0);
    else v.multiplyScalar((s - dec) / s);
    // rolling spin = n x v / R
    w.set(
      (N.y * v.z - N.z * v.y) / R_REAL,
      (N.z * v.x - N.x * v.z) / R_REAL,
      (N.x * v.y - N.y * v.x) / R_REAL
    );
    this.grounded = true;
  }
}

/** Describe the lie at a position: how the ground under the ball modifies the stroke. */
export function evalLie(terrain, x, z) {
  const surf = terrain.surfaceAt(x, z);
  const props = SURF_PROPS[surf];
  const rough = terrain.roughness(x, z, 1.1);
  let power = props.power, disp = props.disp, launchAdd = 0, spin = 1, tag = props.name;
  if (surf === SURF.SAND) { launchAdd = 6; spin = 0.6; }
  if (surf !== SURF.GREEN) {
    if (rough > 0.45) { power *= 0.55; disp += 0.5; tag = 'Buried in Crater'; }
    else if (rough > 0.22) { power *= 0.78; disp += 0.25; tag = tag + ' – Bad Lie'; }
  }
  return { surf, rough, power, disp, launchAdd, spin, tag, penalty: power < props.power };
}

/**
 * Shot shapes: how a golfer works the ball. Multipliers apply on top of the club's numbers.
 * launchMul/launchAdd shape the trajectory height, speedMul the distance, spinMul the backspin (stopping power),
 * side is extra sidespin in rpm (+ = curves left, - = curves right), startYaw the initial line offset in radians
 * (+ = starts left), errMul how much a mistimed swing is punished.
 */
export const SHAPES = {
  normal: { name: 'Normal', launchMul: 1, launchAdd: 0, speedMul: 1, spinMul: 1, side: 0, startYaw: 0, errMul: 1, note: 'Stock shot' },
  stinger: { name: 'Stinger', launchMul: 0.72, launchAdd: 0, speedMul: 0.97, spinMul: 0.7, side: 0, startYaw: 0, errMul: 1.15, note: 'Low, piercing flight under the wind; runs out' },
  punch: { name: 'Punch', launchMul: 0.62, launchAdd: 0, speedMul: 0.76, spinMul: 0.7, side: 0, startYaw: 0, errMul: 0.9, note: 'Low knockdown – short and controlled' },
  high: { name: 'High', launchMul: 1.35, launchAdd: 0, speedMul: 0.96, spinMul: 1.25, side: 0, startYaw: 0, errMul: 1.05, note: 'Towering flight that lands soft' },
  draw: { name: 'Draw', launchMul: 1, launchAdd: 0, speedMul: 1.02, spinMul: 0.88, side: 1000, startYaw: -0.022, errMul: 1.1, note: 'Starts right, curves left, runs out' },
  fade: { name: 'Fade', launchMul: 1, launchAdd: 0, speedMul: 0.98, spinMul: 1.12, side: -1000, startYaw: 0.022, errMul: 1.1, note: 'Starts left, curves right, lands soft' },
  lob: { name: 'Lob', launchMul: 1, launchAdd: 12, speedMul: 0.9, spinMul: 1.3, side: 0, startYaw: 0, errMul: 1.15, note: 'High and soft over trouble' },
  flop: { name: 'Flop', launchMul: 1, launchAdd: 22, speedMul: 0.8, spinMul: 1.6, side: 0, startYaw: 0, errMul: 1.5, note: 'Near-vertical, drops dead – risky' },
};

const SHAPES_BY_CLUB = {
  DR: ['normal', 'stinger', 'high', 'draw', 'fade'],
  '3W': ['normal', 'stinger', 'high', 'draw', 'fade'],
  '5I': ['normal', 'stinger', 'punch', 'high', 'draw', 'fade'],
  '7I': ['normal', 'stinger', 'punch', 'high', 'draw', 'fade'],
  '9I': ['normal', 'punch', 'high', 'lob', 'draw', 'fade'],
  PW: ['normal', 'punch', 'lob', 'flop', 'draw', 'fade'],
  SW: ['normal', 'punch', 'lob', 'flop'],
  PT: ['normal'],
};
/** Shot shapes available with a club, in cycling order. */
export function shapesFor(club) { return SHAPES_BY_CLUB[club.id] || ['normal']; }

/** Turn a swing into an initial velocity/spin. error ∈ [-1,1]: negative = pull/hook, positive = push/slice. */
export function computeShot(club, { power, error, yaw, lie, mods = {}, shape = 'normal', rng = Math.random }) {
  const sh = club.putter ? SHAPES.normal : (SHAPES[shape] || SHAPES.normal);
  const sp = club.putter
    ? club.speed * power
    : club.speed * power * lie.power * (mods.boost ? 1.22 : 1) * sh.speedMul;
  const disp = lie.disp * (rng() - 0.5) * 2;
  const err = clamp(error * sh.errMul + disp * (club.putter ? 0.15 : 0.8), -1.4, 1.4);
  const launch = (((club.launch + lie.launchAdd) * sh.launchMul + sh.launchAdd) * Math.PI) / 180;
  const startYaw = yaw + sh.startYaw - err * 0.075 * club.disp * (club.putter ? 0.25 : 1);   // + error = push right (-x side when facing +z)
  const fx = Math.sin(startYaw), fz = Math.cos(startYaw);
  const vel = new THREE.Vector3(fx * Math.cos(launch) * sp, Math.sin(launch) * sp, fz * Math.cos(launch) * sp);
  const spin = new THREE.Vector3();
  if (!club.putter) {
    const W = club.spin * RPM * (0.6 + 0.4 * power) * lie.spin * sh.spinMul;
    const S = -err * 2400 * RPM * club.disp * (0.5 + 0.5 * power) + sh.side * RPM * (0.5 + 0.5 * power);
    // right = forward x up = (-fz, 0, fx); backspin axis = right
    spin.set(-fz * W, S, fx * W);
  }
  return { vel, spin };
}

/** Run a throw-away sim to the first ground contact: used for the aim preview arc. */
export function previewShot(terrain, wind, from, club, power, yaw, lie, mods, shape = 'normal', opts = {}) {
  // opts.error: swing error to apply (live hook/slice preview); opts.fast: coarser integration, ~2x cheaper (planning)
  const { vel, spin } = computeShot(club, { power, error: opts.error || 0, yaw, lie: { ...lie, disp: 0 }, mods, shape, rng: () => 0.5 });
  const b = new Ball();
  b.place(from.x, from.y, from.z);
  b.launch(vel, spin);
  b.subDt = opts.fast ? 1 / 120 : SUB;
  const world = { terrain, wind, colliders: { near: (x, z, o) => { o.length = 0; return o; } }, cup: null, enemies: null, obstacles: null, time: 0 };
  const pts = [from.clone()];
  const ev = [];
  let landed = null, apex = from.y;
  const stepDt = opts.fast ? 1 / 30 : 1 / 60;
  for (let i = 0; i < 700; i++) {
    b.update(stepDt, world, ev);
    pts.push(b.pos.clone());
    apex = Math.max(apex, b.pos.y);
    if (ev.some((e) => e.t === 'bounce' || e.t === 'oob' || e.t === 'lava')) { landed = b.pos.clone(); break; }
    if (b.state !== 'flight') { landed = b.pos.clone(); break; }
  }
  return { pts, landed: landed || b.pos.clone(), apex };
}

/**
 * Roll a putt (or any ground ball) from `from` with the given power and report where it stops. Uses the real terrain, so
 * slopes (break, uphill/downhill) are included. The cup is ignored: this measures where the ball would stop, not whether it drops.
 */
export function previewPutt(terrain, from, club, power, yaw, lie, opts = {}) {
  const { vel } = computeShot(club, { power, error: opts.error || 0, yaw, lie: { ...lie, disp: 0 }, shape: 'normal', rng: () => 0.5 });
  const b = new Ball();
  b.place(from.x, from.y, from.z);
  b.launch(vel, new THREE.Vector3());
  b.subDt = opts.fast ? 1 / 120 : SUB;
  const world = { terrain, wind: { x: 0, z: 0 }, colliders: { near: (x, z, o) => { o.length = 0; return o; } }, cup: null, enemies: null, obstacles: null, time: 0 };
  const stepDt = opts.fast ? 1 / 30 : 1 / 60;
  const pts = [from.clone()];
  const ev = [];
  const maxT = opts.maxT || 18;
  let t = 0;
  while (b.state === 'flight' && t < maxT) {
    b.update(stepDt, world, ev);
    t += stepDt;
    pts.push(b.pos.clone());
  }
  return { pts, rest: b.pos.clone(), dist: Math.hypot(b.pos.x - from.x, b.pos.z - from.z), state: b.state };
}