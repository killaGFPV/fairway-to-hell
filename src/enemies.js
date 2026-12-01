import * as THREE from 'three';
import { buildUndead, pickLod } from './undead.js';
import { mulberry32, clamp, lerp, rnd, TAU } from './util.js';
import { SURF } from './terrain.js';
import { difficultyFor, spawnParams } from './difficulty.js';

export const ENEMY_TYPES = {
  shambler: { name: 'Zombie Golfer', hp: 45, speed: 1.55, dmg: 9, radius: 0.5, height: 1.8, score: 100, range: 1.25, cd: 1.5, minDiff: 0, weight: 10 },
  crawler: { name: 'Crawler', hp: 22, speed: 2.7, dmg: 7, radius: 0.45, height: 0.8, score: 120, range: 1.05, cd: 1.1, minDiff: 0.1, weight: 5 },
  hound: { name: 'Hellhound', hp: 34, speed: 6.5, dmg: 11, radius: 0.6, height: 1.1, score: 180, range: 1.4, cd: 1.0, minDiff: 0.22, weight: 4 },
  brute: { name: 'Fairway Brute', hp: 190, speed: 1.15, dmg: 24, radius: 0.95, height: 2.9, score: 400, range: 2.0, cd: 2.0, minDiff: 0.55, weight: 2 },
  wraith: { name: 'Caddie Wraith', hp: 28, speed: 3.3, dmg: 8, radius: 0.5, height: 2.0, score: 220, range: 1.4, cd: 1.2, minDiff: 0.38, weight: 3, flying: true },
};

// ---------------------------------------------------------------------------------------------
export class Enemy {
  constructor(type, x, z, mat, terrain) {
    const def = ENEMY_TYPES[type];
    this.type = type; this.def = def;
    this.hp = def.hp * 1; this.maxHp = def.hp;
    this.radius = def.radius; this.height = def.height;
    this.mat = mat.clone(); this.mat.onBeforeCompile = mat.onBeforeCompile;
    const built = buildUndead(type, this.mat);               // Blender model + clips (see undead.js)
    this.variant = built.variant;
    this.setLod = built.setLod; this.levels = built.levels; this.lod = built.level;       // level of detail: fine geometry only near the camera
    this.group = built.root; this.anim = built.anim;
    this.group.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = true; } });
    this.pos = new THREE.Vector3(x, terrain.heightAt(x, z), z);
    this.vel = new THREE.Vector3();
    this.knock = new THREE.Vector3();
    this.alive = true;
    this.state = 'rising'; this.timer = 0;
    this.phase = Math.random() * 10;
    this.atkCd = 0.5; this.atkAnim = 0; this.hitDone = true;
    this.flash = 0; this.ballCd = 0;
    this.burst = 0; this.burstCd = 1 + Math.random() * 2;
    this.yaw = 0;
    this.speedMul = 0.9 + Math.random() * 0.25;
    this.group.position.copy(this.pos);
  }
}

export class EnemySystem {
  constructor(scene, material, fx) {
    this.scene = scene; this.mat = material; this.fx = fx;
    this.list = [];
    this.spawnTimer = 6;
    this.max = 6;
    this.onKill = null;
    this.onPlayerHit = null;
    this.paused = false;
    this.rate = 1;                 // course creature-density multiplier
    this.wind = null;              // live wind {x,z,speed}; set by the game
    this.lodFocus = null;          // where the camera is ({x, z}): creatures far from it are drawn with coarser voxels
    this.lodBias = 0;              // 0..2: the frame-rate governor pushes this up to draw everything coarser
  }

  clear() {
    for (const e of this.list) { this.scene.remove(e.group); e.mat.dispose(); }
    this.list.length = 0;
  }

  spawn(type, x, z, terrain) {
    const e = new Enemy(type, x, z, this.mat, terrain);
    e.pos.y = terrain.visualHeightAt(x, z) - e.height;
    this.scene.add(e.group);
    this.list.push(e);
    this.fx?.dirtBurst(new THREE.Vector3(x, terrain.heightAt(x, z), z), 14);
    this.onSpawn?.(e);
    return e;
  }

  /** Pick a creature type for difficulty d (0..1). Nastier types unlock as d rises and become more common. */
  pickType(d) {
    const opts = Object.entries(ENEMY_TYPES).filter(([, t]) => t.minDiff <= d);
    const w = (t) => (t.minDiff > 0 ? t.weight * (0.5 + 0.5 * d) : t.weight);
    let tot = 0; for (const [, t] of opts) tot += w(t);
    let r = Math.random() * tot;
    for (const [k, t] of opts) { if ((r -= w(t)) <= 0) return k; }
    return 'shambler';
  }

  /** Delay before the first creature of a hole: long on early holes, short late in the round. */
  resetSpawnTimer(hole) { this.spawnTimer = spawnParams(difficultyFor(hole), this.rate).firstDelay; }

  /** Emerge from the ground somewhere around the golfer. */
  spawnAround(player, terrain, difficulty, minD = 38, maxD = 70) {
    for (let a = 0; a < 20; a++) {
      const ang = Math.random() * TAU, d = rnd(Math.random, minD, maxD);
      const x = player.x + Math.cos(ang) * d, z = player.z + Math.sin(ang) * d;
      if (!terrain.inBounds(x, z)) continue;
      const s = terrain.surfaceAt(x, z);
      if (s === SURF.LAVA || s === SURF.SAND) continue;
      return this.spawn(this.pickType(difficulty), x, z, terrain);
    }
    return null;
  }

  /** `hole` is the 0-based hole index on the 18-hole difficulty scale (hole 18 = maximum pressure). */
  update(dt, player, terrain, time, hole, activeSpawning) {
    const d = difficultyFor(hole);
    const sp = spawnParams(d, this.rate);
    this.max = sp.maxAlive;
    if (activeSpawning && !this.paused) {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0 && this.list.filter((e) => e.alive).length < this.max) {
        this.spawnAround(player, terrain, d);
        this.spawnTimer = sp.interval * rnd(Math.random, 1 - sp.jitter, 1 + sp.jitter);
      }
    }
    for (let i = this.list.length - 1; i >= 0; i--) {
      const e = this.list[i];
      this.updateOne(e, dt, player, terrain, time);
      if (e.state === 'gone') { this.scene.remove(e.group); e.mat.dispose(); this.list.splice(i, 1); }
    }
  }

  updateOne(e, dt, player, terrain, time) {
    const def = e.def;
    if (this.lodFocus && e.levels.length > 1) {
      const l = pickLod(e.levels, Math.hypot(e.pos.x - this.lodFocus.x, e.pos.z - this.lodFocus.z), e.lod, this.lodBias);
      if (l !== e.lod) { e.lod = l; e.setLod(l); }
    }
    e.timer += dt;
    e.phase += dt * (def.speed * 2.2 + 2);
    if (e.flash > 0) { e.flash -= dt; }
    e.mat.emissive.setRGB(Math.max(0, e.flash) * 2.2, Math.max(0, e.flash) * 0.2, 0);

    const h = terrain.visualHeightAt(e.pos.x, e.pos.z);
    if (e.state === 'rising') {
      const u = clamp(e.timer / 1.4, 0, 1);
      e.pos.y = lerp(h - e.height, h, 1 - (1 - u) * (1 - u));
      if (Math.random() < 0.3) this.fx?.dirtBurst(new THREE.Vector3(e.pos.x, h, e.pos.z), 1);
      if (u >= 1) { e.state = 'chase'; e.timer = 0; }
      this.sync(e, false, 0, dt);
      return;
    }
    if (e.state === 'dying') {
      const u = clamp(e.timer / 1.1, 0, 1);
      e.group.rotation.x = -u * 1.45 * (e.type === 'wraith' ? 0.2 : 1);
      e.pos.y = (e.type === 'wraith' ? lerp(e.pos.y, h, 0.1) : h) - (u > 0.6 ? (u - 0.6) * 2.5 : 0);
      e.group.position.copy(e.pos);
      if (u >= 1) e.state = 'gone';
      return;
    }

    // --- chase
    const dx = player.x - e.pos.x, dz = player.z - e.pos.z;
    const dist = Math.hypot(dx, dz) || 1;
    let speed = def.speed * e.speedMul;
    if (e.type === 'hound') {
      e.burstCd -= dt;
      if (e.burstCd < 0 && dist > 6) { e.burst = 1.2; e.burstCd = rnd(Math.random, 2.5, 4.5); }
      if (e.burst > 0) { e.burst -= dt; speed *= 1.7; }
    }
    // zombies get faster the closer they smell the golfer? no – keep it slow, spooky
    let moving = false;
    if (e.atkAnim <= 0 && dist > def.range * 0.85) {
      let dirx = dx / dist, dirz = dz / dist;
      // avoid lava / out of bounds
      if (e.type !== 'wraith') {
        for (const turn of [0, 0.7, -0.7, 1.4, -1.4]) {
          const c = Math.cos(turn), s = Math.sin(turn);
          const tx = dirx * c - dirz * s, tz = dirx * s + dirz * c;
          const px = e.pos.x + tx * 1.6, pz = e.pos.z + tz * 1.6;
          if (terrain.inBounds(px, pz) && terrain.surfaceAt(px, pz) !== SURF.LAVA) { dirx = tx; dirz = tz; break; }
        }
      }
      // wind helps or hinders: tailwind speeds ground creatures up, headwind slows them (up to +/-20%)
      if (this.wind && e.type !== 'wraith') speed *= 1 + Math.max(-0.2, Math.min(0.2, (this.wind.x * dirx + this.wind.z * dirz) * 0.012));
      e.pos.x += dirx * speed * dt; e.pos.z += dirz * speed * dt;
      e.yaw = Math.atan2(dirx, dirz);
      moving = true;
    } else if (dist <= def.range * 1.1) {
      e.yaw = Math.atan2(dx, dz);
    }
    // wraiths are weightless: the wind carries them
    if (this.wind && e.type === 'wraith') { e.pos.x += this.wind.x * 0.12 * dt; e.pos.z += this.wind.z * 0.12 * dt; }
    // knock-back
    if (e.knock.lengthSq() > 0.0004) {
      e.pos.x += e.knock.x * dt; e.pos.z += e.knock.z * dt;
      e.knock.multiplyScalar(Math.max(0, 1 - 5 * dt));
    }
    // soft separation
    for (const o of this.list) {
      if (o === e || !o.alive) continue;
      const ox = e.pos.x - o.pos.x, oz = e.pos.z - o.pos.z, od = Math.hypot(ox, oz), min = e.radius + o.radius;
      if (od < min && od > 0.001) { e.pos.x += (ox / od) * (min - od) * 0.5; e.pos.z += (oz / od) * (min - od) * 0.5; }
    }
    const hh = terrain.visualHeightAt(e.pos.x, e.pos.z);
    e.pos.y = e.type === 'wraith' ? lerp(e.pos.y, hh + 1.3 + Math.sin(time * 1.5 + e.phase) * 0.25, 1 - Math.exp(-dt * 4)) : hh;

    // --- attack
    e.atkCd -= dt;
    if (e.atkAnim > 0) {
      e.atkAnim -= dt / 0.55;
      if (!e.hitDone && e.atkAnim < 0.5) {
        e.hitDone = true;
        const d2 = Math.hypot(player.x - e.pos.x, player.z - e.pos.z);
        if (d2 < def.range * 1.35 && this.onPlayerHit) this.onPlayerHit(def.dmg, e);
      }
    } else if (dist < def.range && e.atkCd <= 0) {
      e.atkAnim = 1; e.hitDone = false; e.atkCd = def.cd;
    }
    this.sync(e, moving, e.atkAnim, dt);
  }

  sync(e, moving, attack, dt = 0) {
    e.group.position.copy(e.pos);
    e.group.rotation.y = e.yaw;
    e.anim(e, dt, moving, attack);
  }

  /** Apply damage; returns true if this killed the enemy. */
  damage(e, amt, dirx = 0, dirz = 0, knock = 6) {
    if (!e.alive || e.state === 'rising') return false;
    e.hp -= amt;
    e.flash = 0.25;
    const l = Math.hypot(dirx, dirz) || 1;
    e.knock.x += (dirx / l) * knock / (e.type === 'brute' ? 3 : 1);
    e.knock.z += (dirz / l) * knock / (e.type === 'brute' ? 3 : 1);
    this.fx?.blood(new THREE.Vector3(e.pos.x, e.pos.y + e.height * 0.6, e.pos.z), Math.min(24, 5 + amt * 0.3), dirx, dirz);
    if (e.hp <= 0) {
      e.alive = false; e.state = 'dying'; e.timer = 0;
      this.onKill?.(e);
      return true;
    }
    return false;
  }

  /** Damage everything in a radius with falloff. */
  blast(pos, radius, dmg, knock = 14) {
    let kills = 0;
    for (const e of this.list) {
      if (!e.alive) continue;
      const d = Math.hypot(e.pos.x - pos.x, e.pos.z - pos.z);
      if (d > radius + e.radius) continue;
      const f = 1 - Math.min(1, d / (radius + e.radius)) * 0.7;
      if (this.damage(e, dmg * f, e.pos.x - pos.x, e.pos.z - pos.z, knock * f)) kills++;
    }
    return kills;
  }

  nearest(x, z, maxD = 1e9) {
    let best = null, bd = maxD;
    for (const e of this.list) {
      if (!e.alive || e.state === 'rising') continue;
      const d = Math.hypot(e.pos.x - x, e.pos.z - z);
      if (d < bd) { bd = d; best = e; }
    }
    return best;
  }

  get aliveCount() { return this.list.filter((e) => e.alive).length; }
}



