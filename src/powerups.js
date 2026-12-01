import * as THREE from 'three';
import { makeMineModel } from './props.js';
import { SURF } from './terrain.js';
import { rnd, TAU } from './util.js';

export const POWERUP_ORDER = ['mine', 'explosive', 'storm', 'mulligan', 'heal', 'hellfire', 'anchor'];

export const POWERUPS = {
  mine: { name: 'Buried Landmines', icon: '💣', qty: 3, weight: 3, desc: 'Bury a mine at your feet. Whatever steps on it eats a crater. Pack of 3.' },
  explosive: { name: 'Exploding Ball', icon: '☄️', qty: 1, weight: 3, desc: 'Arm your next shot. Detonates on impact — or press again mid-flight to blow it early.' },
  storm: { name: 'Lightning Storm', icon: '⚡', qty: 1, weight: 2, desc: 'Summon a 10-second storm that smites nearby creatures and scorches the earth.' },
  mulligan: { name: 'Mulligan', icon: '🔄', qty: 1, weight: 2, desc: 'Rewind your last stroke — ball, strokes and penalties, even mid-flight.' },
  heal: { name: '19th-Hole Flask', icon: '🧪', qty: 1, weight: 3, desc: 'Down a questionable flask for +40 HP.' },
  hellfire: { name: 'Hellfire Drive', icon: '🔥', qty: 1, weight: 3, desc: 'Next shot launches 22% harder as a flaming ball that sears what it hits.' },
  anchor: { name: 'Anchor Ball', icon: '⚓', qty: 1, weight: 2, desc: 'Your next ball dead-stops the instant it lands. Spin-proof precision.' },
};

export function rollChoices(rng, n = 3) {
  const pool = POWERUP_ORDER.map((id) => ({ id, w: POWERUPS[id].weight }));
  const out = [];
  while (out.length < n && pool.length) {
    let tot = 0; for (const p of pool) tot += p.w;
    let r = rng() * tot, i = 0;
    for (; i < pool.length; i++) { r -= pool[i].w; if (r <= 0) break; }
    out.push(pool.splice(Math.min(i, pool.length - 1), 1)[0].id);
  }
  return out;
}

/** Buryable landmines. */
export class MineSystem {
  constructor(game) {
    this.game = game;
    this.mines = [];
    this.geo = makeMineModel();
    this.mat = null;
  }

  bury(x, z) {
    const g = this.game, t = g.terrain;
    t.dent(x, z, 0.8, 0.16, { rim: 0.12 });
    const mesh = new THREE.Mesh(this.geo, g.voxMat);
    mesh.position.set(x, t.visualHeightAt(x, z) - 0.04, z);
    mesh.rotation.y = Math.random() * TAU;
    mesh.receiveShadow = true;
    g.scene.add(mesh);
    g.fx.dirtBurst(new THREE.Vector3(x, t.heightAt(x, z), z), 10);
    this.mines.push({ x, z, mesh, arm: 1.2, boom: -1, blink: 0 });
  }

  update(dt) {
    const g = this.game;
    for (let i = this.mines.length - 1; i >= 0; i--) {
      const m = this.mines[i];
      m.arm -= dt;
      m.blink += dt;
      m.mesh.visible = true;
      if (m.boom >= 0) {
        m.boom -= dt;
        if (m.boom <= 0) { this.detonate(i); continue; }
      } else if (m.arm <= 0) {
        for (const e of g.enemies.list) {
          if (!e.alive || e.state === 'rising' || e.def.flying) continue;
          if (Math.hypot(e.pos.x - m.x, e.pos.z - m.z) < 1.5) { m.boom = 0.05; g.audio.beepMine(); break; }
        }
      }
    }
  }

  detonate(i) {
    const g = this.game, m = this.mines[i];
    const t = g.terrain, y = t.heightAt(m.x, m.z);
    const p = new THREE.Vector3(m.x, y + 0.3, m.z);
    g.fx.explosion(p, 6);
    g.audio.explosion(1);
    g.camera.kick(0.5);
    g.enemies.blast(p, 6.5, 120, 18);
    t.dent(m.x, m.z, 3.2, 1.0, { surf: SURF.SCORCH, rim: 0.25 });
    g.scene.remove(m.mesh);
    this.mines.splice(i, 1);
    // chain reaction
    for (const o of this.mines) if (o.boom < 0 && Math.hypot(o.x - m.x, o.z - m.z) < 6) o.boom = 0.18;
    g.onExplosion?.(p, 6.5);
  }

  clear() {
    for (const m of this.mines) this.game.scene.remove(m.mesh);
    this.mines.length = 0;
  }
}

/** Timed lightning storm. */
export class StormSystem {
  constructor(game) { this.game = game; this.time = 0; this.strikeT = 0; }
  get active() { return this.time > 0; }
  start(dur = 10) { this.time = dur; this.strikeT = 0.1; }
  stop() { this.time = 0; }
  update(dt) {
    if (this.time <= 0) return;
    this.time -= dt;
    this.strikeT -= dt;
    if (this.strikeT <= 0) { this.strikeT = rnd(Math.random, 0.3, 0.75); this.strike(); }
  }
  strike() {
    const g = this.game, t = g.terrain, c = g.golfer.root.position;
    let x, z;
    const cands = g.enemies.list.filter((e) => e.alive && Math.hypot(e.pos.x - c.x, e.pos.z - c.z) < 75).sort(
      (a, b) => Math.hypot(a.pos.x - c.x, a.pos.z - c.z) - Math.hypot(b.pos.x - c.x, b.pos.z - c.z)
    );
    if (cands.length && Math.random() < 0.8) {
      const e = cands[Math.floor(Math.random() * Math.min(3, cands.length))];
      x = e.pos.x + (Math.random() - 0.5) * 1.5; z = e.pos.z + (Math.random() - 0.5) * 1.5;
    } else {
      const a = Math.random() * TAU, d = rnd(Math.random, 9, 38);
      x = c.x + Math.cos(a) * d; z = c.z + Math.sin(a) * d;
    }
    if (!t.inBounds(x, z)) return;
    const y = t.heightAt(x, z);
    g.fx.bolt(x, z, y);
    g.sky.strike();
    g.audio.thunder();
    g.camera.kick(0.18);
    const p = new THREE.Vector3(x, y, z);
    g.enemies.blast(p, 4.2, 85, 10);
    t.dent(x, z, 1.4, 0.4, { surf: SURF.SCORCH, rim: 0.15 });
  }
}

