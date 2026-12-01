import * as THREE from 'three';
import { VoxelModel, jitter, TEX } from './voxel.js';
import { BALL_R } from './physics.js';
import { SURF } from './terrain.js';
import { mulberry32, rnd, TAU, clamp } from './util.js';

const VS = 0.06;

function slabModel(hx, hz, h, seed, color = 0x6b6b72) {
  const rng = mulberry32(seed);
  const m = new VoxelModel();
  m.defTex = TEX.STONE;
  const nx = Math.round((hx * 2) / VS), nz = Math.round((hz * 2) / VS), ny = Math.round(h / VS);
  m.box(0, 0, 0, nx - 1, ny - 1, nz - 1, (x, y, z) => (rng() < 0.1 ? jitter(0x3e5a35, 0.1, rng) : jitter(color, 0.1, rng)));
  // crenellations + glowing runes
  for (let x = 0; x < nx; x += 2) m.set(x, ny, 0, 0x555560);
  for (let i = 0; i < Math.max(2, nx / 4); i++) m.set(1 + Math.floor(rng() * (nx - 2)), 1 + Math.floor(rng() * (ny - 2)), nz, 0xff4a10, 0.9);
  return m.build(VS);
}

function circleCollide(ball, cx, cz, r, e, minOut = 0) {
  const dx = ball.pos.x - cx, dz = ball.pos.z - cz, d = Math.hypot(dx, dz), rr = r + BALL_R;
  if (d >= rr) return false;
  const nx = dx / (d || 1), nz = dz / (d || 1);
  ball.pos.x = cx + nx * rr; ball.pos.z = cz + nz * rr;
  const vn = ball.vel.x * nx + ball.vel.z * nz;
  if (vn < 0) { ball.vel.x -= (1 + e) * vn * nx; ball.vel.z -= (1 + e) * vn * nz; }
  if (minOut) {
    const s = Math.hypot(ball.vel.x, ball.vel.z);
    if (s < minOut) { ball.vel.x = nx * minOut; ball.vel.z = nz * minOut; }
  }
  return true;
}

/** Circle vs oriented box, optionally moving/rotating. */
function obbCollide(ball, cx, cz, hx, hz, yaw, ov, e) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const dx = ball.pos.x - cx, dz = ball.pos.z - cz;
  const lx = c * dx - s * dz, lz = s * dx + c * dz;
  const qx = clamp(lx, -hx, hx), qz = clamp(lz, -hz, hz);
  let ex = lx - qx, ez = lz - qz;
  let dist = Math.hypot(ex, ez);
  if (dist >= BALL_R) return false;
  let nlx, nlz, pen;
  if (dist < 1e-5) { // centre inside the box: push out along the shallowest axis
    const px = hx - Math.abs(lx), pz = hz - Math.abs(lz);
    if (px < pz) { nlx = Math.sign(lx) || 1; nlz = 0; pen = px + BALL_R; } else { nlx = 0; nlz = Math.sign(lz) || 1; pen = pz + BALL_R; }
  } else { nlx = ex / dist; nlz = ez / dist; pen = BALL_R - dist; }
  const nx = c * nlx + s * nlz, nz = -s * nlx + c * nlz;
  ball.pos.x += nx * pen; ball.pos.z += nz * pen;
  const rvx = ball.vel.x - ov.x, rvz = ball.vel.z - ov.z;
  const vn = rvx * nx + rvz * nz;
  if (vn < 0) {
    ball.vel.x = rvx - (1 + e) * vn * nx + ov.x;
    ball.vel.z = rvz - (1 + e) * vn * nz + ov.z;
  }
  return true;
}

const ZERO = { x: 0, z: 0 };

class Obstacle {
  constructor(mat, x, z, terrain) {
    this.x = x; this.z = z; this.y = terrain.heightAt(x, z);
    this.mat = mat;
    this.group = new THREE.Group();
    this.group.position.set(x, this.y - 0.03, z);
    this.hit = 0;
  }
  update() {}
  collide() {}
  dispose(scene) {
    scene.remove(this.group);
    this.group.traverse((o) => { if (o.isMesh) o.geometry.dispose(); });
  }
  mesh(geo) {
    const m = new THREE.Mesh(geo, this.mat);
    m.castShadow = true; m.receiveShadow = true;
    this.group.add(m);
    return m;
  }
}

class Wall extends Obstacle {
  constructor(mat, x, z, terrain, rng, yaw) {
    super(mat, x, z, terrain);
    this.hx = rnd(rng, 0.22, 0.5); this.hz = 0.09; this.h = 0.38; this.yaw = yaw;
    this.mesh(slabModel(this.hx, this.hz, this.h, Math.floor(rng() * 1e6)));
    this.group.rotation.y = yaw;
    this.kind = 'Tombstone Wall';
  }
  collide(ball, dt, ev) {
    if (ball.pos.y - BALL_R > this.y + this.h) return;
    if (obbCollide(ball, this.x, this.z, this.hx, this.hz, this.yaw, ZERO, 0.78)) ev.push({ t: 'obstacle', kind: 'wall' });
  }
}

class Bumper extends Obstacle {
  constructor(mat, x, z, terrain, rng) {
    super(mat, x, z, terrain);
    this.r = 0.22; this.h = 0.36;
    const m = new VoxelModel();
    const R = Math.round(this.r / VS), H = Math.round(this.h / VS);
    const rr = mulberry32(5);
    for (let y = 0; y < H; y++) for (let a = -R; a <= R; a++) for (let b = -R; b <= R; b++) {
      const d = Math.hypot(a, b);
      if (d > R) continue;
      const rim = y === H - 1 || d > R - 1.2;
      const ring = y === Math.floor(H / 2);
      m.set(a, y, b, ring ? 0xff4a10 : jitter(0x2a2024, 0.15, rr), ring ? 1 : 0);
      if (y === H - 1 && d < R - 2) m.set(a, y, b, d < 2 ? 0xffd060 : 0xff6a1a, 0.9);
    }
    this.skin = this.mesh(m.build(VS));
    this.kind = 'Hellfire Bumper';
  }
  collide(ball, dt, ev) {
    if (ball.pos.y - BALL_R > this.y + this.h) return;
    if (circleCollide(ball, this.x, this.z, this.r, 1.15, 2.6)) { this.hit = 0.3; ev.push({ t: 'obstacle', kind: 'bumper' }); }
  }
  update(dt) {
    if (this.hit > 0) this.hit -= dt;
    this.skin.scale.setScalar(1 + Math.max(0, this.hit) * 0.5);
  }
}

class Spinner extends Obstacle {
  constructor(mat, x, z, terrain, rng) {
    super(mat, x, z, terrain);
    this.len = rnd(rng, 0.45, 0.7); this.h = 0.38;
    this.omega = (rng() < 0.5 ? -1 : 1) * rnd(rng, 1.4, 2.4);
    this.theta = rng() * TAU;
    const post = new VoxelModel();
    post.box(0, 0, 0, 2, Math.round(0.45 / VS), 2, (x, y, z) => jitter(0x3a3a40, 0.1, rng));
    this.mesh(post.build(VS));
    const bar = new VoxelModel();
    const nx = Math.round((this.len * 2) / VS), nz = 3, ny = Math.round(this.h / VS);
    bar.box(0, 0, 0, nx - 1, ny - 1, nz - 1, (x, y, z) => (x % 8 < 4 ? jitter(0x7a1a1a, 0.1, rng) : jitter(0x2a2a30, 0.1, rng)));
    for (let x = 0; x < nx; x += 3) bar.set(x, ny, 1, 0xff4a10, 0.9);
    this.bar = new THREE.Group();
    const bm = new THREE.Mesh(bar.build(VS), mat); bm.castShadow = true; bm.receiveShadow = true;
    this.bar.add(bm);
    this.bar.position.y = 0.06;
    this.group.add(this.bar);
    this.hz = 3 * VS / 2;
    this.kind = 'Reaper Blade';
  }
  update(dt) { this.theta += this.omega * dt; this.bar.rotation.y = this.theta; }
  collide(ball, dt, ev) {
    if (ball.pos.y - BALL_R > this.y + this.h + 0.06) return;
    if (circleCollide(ball, this.x, this.z, 0.1, 0.6)) ev.push({ t: 'obstacle', kind: 'post' });
    const dx = ball.pos.x - this.x, dz = ball.pos.z - this.z;
    const ov = { x: this.omega * dz, z: -this.omega * dx };
    if (obbCollide(ball, this.x, this.z, this.len, this.hz, this.theta, ov, 0.7)) ev.push({ t: 'obstacle', kind: 'spinner' });
  }
}

class Slider extends Obstacle {
  constructor(mat, x, z, terrain, rng, yaw) {
    super(mat, x, z, terrain);
    this.hx = 0.3; this.hz = 0.09; this.h = 0.38; this.yaw = yaw;
    this.amp = rnd(rng, 0.6, 1.1); this.speed = rnd(rng, 1.1, 1.9); this.phase = rng() * TAU;
    this.cx = x; this.cz = z; this.t = 0;
    // moves along the wall's own long axis
    this.ax = Math.cos(yaw); this.az = -Math.sin(yaw);
    this.mesh(slabModel(this.hx, this.hz, this.h, Math.floor(rng() * 1e6), 0x7a3a3a));
    this.group.rotation.y = yaw;
    this.vel = { x: 0, z: 0 };
    this.kind = 'Sliding Crypt Door';
  }
  update(dt) {
    this.t += dt;
    const s = Math.sin(this.t * this.speed + this.phase), c = Math.cos(this.t * this.speed + this.phase);
    this.x = this.cx + this.ax * this.amp * s; this.z = this.cz + this.az * this.amp * s;
    this.vel.x = this.ax * this.amp * this.speed * c; this.vel.z = this.az * this.amp * this.speed * c;
    this.group.position.x = this.x; this.group.position.z = this.z;
  }
  collide(ball, dt, ev) {
    if (ball.pos.y - BALL_R > this.y + this.h) return;
    if (obbCollide(ball, this.x, this.z, this.hx, this.hz, this.yaw, this.vel, 0.7)) ev.push({ t: 'obstacle', kind: 'slider' });
  }
}

class LavaPit extends Obstacle {
  constructor(mat, x, z, terrain, rng) {
    super(mat, x, z, terrain);
    this.r = rnd(rng, 0.32, 0.5);
    const m = new VoxelModel();
    m.defTex = TEX.LAVA;
    const R = Math.round(this.r / (VS * 0.5));
    for (let a = -R; a <= R; a++) for (let b = -R; b <= R; b++) {
      const d = Math.hypot(a, b);
      if (d > R + rng() * 0.8) continue;
      const rim = d > R - 1.6;
      m.set(a, 0, b, rim ? jitter(0x2a1a14, 0.2, rng) : jitter(0xff4a10, 0.3, rng), rim ? 0 : 1);
      if (rim) m.set(a, 1, b, jitter(0x1a1210, 0.2, rng));
    }
    this.mesh(m.build(VS * 0.5));
    this.group.position.y = this.y + 0.02;
    this.kind = 'Lava Pit';
  }
  collide(ball, dt, ev) {
    if (ball.pos.y > this.y + 0.6) return;
    if (Math.hypot(ball.pos.x - this.x, ball.pos.z - this.z) < this.r * 0.8) { ball.state = 'lava'; ev.push({ t: 'lava' }); }
  }
}

/** A little cluster of skull-posts – a plinko field the ball has to thread. */
class Pegs extends Obstacle {
  constructor(mat, x, z, terrain, rng) {
    super(mat, x, z, terrain);
    this.r = 0.1; this.h = 0.3;
    this.pegs = [];
    const n = 3 + Math.floor(rng() * 3), rr = rnd(rng, 0.28, 0.45);
    const a0 = rng() * TAU;
    for (let i = 0; i < n; i++) {
      const a = a0 + (i / n) * TAU;
      const px = i === 0 && n > 3 ? 0 : Math.cos(a) * rr, pz = i === 0 && n > 3 ? 0 : Math.sin(a) * rr;
      this.pegs.push({ x: x + px, z: z + pz });
      const m = new VoxelModel();
      m.defTex = TEX.STONE;
      for (let y = 0; y < Math.round(this.h / VS); y++) for (let a2 = -1; a2 <= 1; a2++) for (let b = -1; b <= 1; b++) {
        if (Math.abs(a2) + Math.abs(b) > 1.5 && y > 1) continue;
        m.set(a2, y, b, jitter(0x8a8a92, 0.12, rng));
      }
      m.set(0, Math.round(this.h / VS), 0, 0xff6a1a, 1);
      const mesh = this.mesh(m.build(VS));
      mesh.position.set(px, 0, pz);
    }
    this.kind = 'Skull Posts';
  }
  collide(ball, dt, ev) {
    if (ball.pos.y - BALL_R > this.y + this.h) return;
    for (const p of this.pegs) if (circleCollide(ball, p.x, p.z, this.r, 0.8)) ev.push({ t: 'obstacle', kind: 'peg' });
  }
}

/** Grave-dirt patch that drags the ball to a crawl. */
class Mud extends Obstacle {
  constructor(mat, x, z, terrain, rng) {
    super(mat, x, z, terrain);
    this.r = rnd(rng, 0.35, 0.6);
    const m = new VoxelModel();
    m.defTex = TEX.ROCK;
    const R = Math.round(this.r / (VS * 0.6));
    for (let a = -R; a <= R; a++) for (let b = -R; b <= R; b++) {
      if (Math.hypot(a, b) > R + rng() * 0.9 - 0.4) continue;
      m.set(a, 0, b, jitter(0x4a3320, 0.25, rng));
    }
    this.mesh(m.build(VS * 0.6));
    this.group.position.y = this.y + 0.015;
    this.kind = 'Grave Mud';
  }
  collide(ball, dt) {
    if (ball.pos.y > this.y + 0.5) return;
    if (Math.hypot(ball.pos.x - this.x, ball.pos.z - this.z) < this.r) {
      const k = Math.max(0, 1 - 4.5 * dt);
      ball.vel.x *= k; ball.vel.z *= k;
    }
  }
}
export class MiniPutt {
  constructor(scene, material) {
    this.scene = scene; this.mat = material;
    this.obstacles = [];
    this.active = false;
    this.summary = [];
  }

  clear() {
    for (const o of this.obstacles) o.dispose(this.scene);
    this.obstacles.length = 0;
    this.active = false;
    this.summary = [];
  }

  /** Scatter plenty of small obstacles in a corridor between the ball and the cup. */
  start(ball, cup, terrain, seed) {
    this.clear();
    this.active = true;
    const rng = mulberry32(seed);
    const dx = cup.x - ball.x, dz = cup.z - ball.z, dist = Math.hypot(dx, dz);
    const ux = dx / dist, uz = dz / dist, yawAcross = Math.atan2(uz, ux) + Math.PI / 2;  // wall perpendicular to the putt line
    const n = dist < 4 ? 5 : dist < 8 ? 9 : dist < 14 ? 13 : 16 + Math.floor(rng() * 4);
    const kinds = ['wall', 'wall', 'bumper', 'bumper', 'bumper', 'spinner', 'spinner', 'slider', 'slider', 'lava', 'lava', 'pegs', 'pegs', 'mud'];
    const spread = Math.min(3.2, 1.0 + dist * 0.2);
    const placed = [];
    for (let i = 0; i < n; i++) {
      for (let attempt = 0; attempt < 40; attempt++) {
        const f = rnd(rng, 0.14, 0.9), lat = rnd(rng, -spread, spread) * (rng() < 0.35 ? 0.35 : 1);
        const x = ball.x + ux * dist * f - uz * lat, z = ball.z + uz * dist * f + ux * lat;
        if (Math.hypot(x - cup.x, z - cup.z) < 1.2 || Math.hypot(x - ball.x, z - ball.z) < 1.1) continue;
        if (!terrain.inBounds(x, z)) continue;
        const s = terrain.surfaceAt(x, z);
        if (s !== SURF.GREEN && s !== SURF.FRINGE) continue;
        if (placed.some((p) => Math.hypot(p.x - x, p.z - z) < 1.1)) continue;
        const kind = kinds[Math.floor(rng() * kinds.length)];
        let o;
        const yaw = yawAcross + rnd(rng, -0.7, 0.7);
        if (kind === 'wall') o = new Wall(this.mat, x, z, terrain, rng, yaw);
        else if (kind === 'bumper') o = new Bumper(this.mat, x, z, terrain, rng);
        else if (kind === 'spinner') o = new Spinner(this.mat, x, z, terrain, rng);
        else if (kind === 'slider') o = new Slider(this.mat, x, z, terrain, rng, yawAcross + rnd(rng, -0.5, 0.5) + Math.PI / 2);
        else if (kind === 'pegs') o = new Pegs(this.mat, x, z, terrain, rng);
        else if (kind === 'mud') o = new Mud(this.mat, x, z, terrain, rng);
        else o = new LavaPit(this.mat, x, z, terrain, rng);
        o.group.traverse((m) => { if (m.isMesh) { m.castShadow = true; } });
        this.scene.add(o.group);
        this.obstacles.push(o);
        placed.push({ x, z });
        this.summary.push(o.kind);
        break;
      }
    }
    // compact summary: "3× Hellfire Bumper · 2× Reaper Blade ..."
    const counts = {};
    for (const k of this.summary) counts[k] = (counts[k] || 0) + 1;
    this.summary = Object.entries(counts).map(([k, c]) => (c > 1 ? `${c}× ${k}` : k));
  }
  update(dt) {
    for (const o of this.obstacles) o.update(dt);
  }
}



