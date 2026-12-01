import * as THREE from 'three';
import { clamp, TAU } from './util.js';

const MAXD = 900;     // lit debris cubes
const MAXS = 500;     // bright sparks

export class FX {
  constructor(scene, terrain = null) {
    this.scene = scene;
    this.terrain = terrain;
    this.time = 0;

    // ---- lit debris (dirt/blood/chunks/smoke)
    const geo = new THREE.BoxGeometry(1, 1, 1);
    this.debrisMesh = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ color: 0xffffff }), MAXD);
    this.debrisMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.debrisMesh.frustumCulled = false;
    this.debrisMesh.castShadow = true;
    scene.add(this.debrisMesh);
    this.D = Array.from({ length: MAXD }, () => ({ life: 0, p: new THREE.Vector3(), v: new THREE.Vector3(), s: 0.1, r: new THREE.Vector3(), w: new THREE.Vector3(), grav: 1, smoke: false, bounce: 0.3 }));
    this.dIdx = 0;
    this.debrisMesh.count = MAXD;
    const m0 = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < MAXD; i++) { this.debrisMesh.setMatrixAt(i, m0); this.debrisMesh.setColorAt(i, new THREE.Color(0)); }

    // ---- bright sparks (emissive, unlit, bloom food)
    this.sparkMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: true }), MAXS);
    this.sparkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.sparkMesh.frustumCulled = false;
    scene.add(this.sparkMesh);
    this.S = Array.from({ length: MAXS }, () => ({ life: 0, max: 1, p: new THREE.Vector3(), v: new THREE.Vector3(), s: 0.1, grav: 0, col: new THREE.Color() }));
    this.sIdx = 0;
    for (let i = 0; i < MAXS; i++) { this.sparkMesh.setMatrixAt(i, m0); this.sparkMesh.setColorAt(i, new THREE.Color(0)); }

    // ---- reusable explosion visuals
    this.blasts = [];
    this.rings = [];
    this.bolts = [];
    this.lights = [0, 1].map(() => { const l = new THREE.PointLight(0xff8a30, 0, 70, 1.6); l.userData.t = 0; scene.add(l); return l; });
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._e = new THREE.Euler(); this._s = new THREE.Vector3(); this._c = new THREE.Color();
  }

  setTerrain(t) { this.terrain = t; }

  // ---- emitters --------------------------------------------------------------------------------
  _debris(pos, vel, size, color, life = 2.5, { grav = 1, smoke = false, bounce = 0.3 } = {}) {
    const idx = this.dIdx; this.dIdx = (idx + 1) % MAXD;
    const d = this.D[idx];
    d.life = life; d.max = life; d.p.copy(pos); d.v.copy(vel); d.s = size; d.grav = grav; d.smoke = smoke; d.bounce = bounce;
    d.r.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
    d.w.set((Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12);
    this.debrisMesh.setColorAt(idx, this._c.set(color));
    this.debrisMesh.instanceColor.needsUpdate = true;
  }

  _spark(pos, vel, size, color, life = 0.6, grav = 0) {
    const i = this.sIdx; this.sIdx = (i + 1) % MAXS;
    const s = this.S[i];
    s.life = life; s.max = life; s.p.copy(pos); s.v.copy(vel); s.s = size; s.grav = grav; s.col.copy(color);
    this.sparkMesh.setColorAt(i, color); this.sparkMesh.instanceColor.needsUpdate = true;
  }

  blood(pos, n, dx = 0, dz = 0) {
    const v = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      v.set(dx * 0.15 + (Math.random() - 0.5) * 5, 2 + Math.random() * 4, dz * 0.15 + (Math.random() - 0.5) * 5);
      this._debris(pos, v, 0.06 + Math.random() * 0.08, Math.random() < 0.7 ? 0x8a0f12 : 0x5a1a1a, 1.5 + Math.random());
    }
  }

  dirtBurst(pos, n, colors = [0x4a3020, 0x3a2a18, 0x2f6a24]) {
    const v = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      v.set((Math.random() - 0.5) * 4, 1.5 + Math.random() * 3.5, (Math.random() - 0.5) * 4);
      this._debris(pos, v, 0.08 + Math.random() * 0.12, colors[(Math.random() * colors.length) | 0], 1.2 + Math.random() * 1.2);
    }
  }

  /** Grass/turf flung up by a club strike. */
  divot(pos, dirx, dirz, n = 16, grassColor = 0x2f9a2c) {
    const v = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      v.set(dirx * (3 + Math.random() * 5) + (Math.random() - 0.5) * 2, 2 + Math.random() * 3, dirz * (3 + Math.random() * 5) + (Math.random() - 0.5) * 2);
      this._debris(pos, v, 0.07 + Math.random() * 0.1, Math.random() < 0.55 ? grassColor : 0x4a3020, 1.6 + Math.random());
    }
  }

  sparksAt(pos, n, color = 0xffaa40, speed = 6, size = 0.12, life = 0.6) {
    const v = new THREE.Vector3(), c = new THREE.Color(color).multiplyScalar(2.4);
    for (let i = 0; i < n; i++) {
      v.set((Math.random() - 0.5) * speed, Math.random() * speed, (Math.random() - 0.5) * speed);
      this._spark(pos, v, size * (0.5 + Math.random()), c, life * (0.6 + Math.random() * 0.7), 6);
    }
  }

  trail(pos, color) { this._spark(pos, this._s.set(0, 0, 0), 0.1, color, 0.7, 0); }

  firework(pos, color = 0xffd24a) {
    const v = new THREE.Vector3(), c = new THREE.Color(color).multiplyScalar(2.8);
    for (let i = 0; i < 60; i++) {
      v.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().multiplyScalar(6 + Math.random() * 6);
      this._spark(pos, v, 0.16, c, 1.2 + Math.random() * 0.6, 7);
    }
  }

  /** Club-slam impact: dust shockwave ring, turf chunks and sparks. */
  slam(pos, power = 1) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.8, 1, 40), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.3, 0.8), transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2; ring.position.copy(pos); ring.position.y += 0.1;
    this.scene.add(ring);
    this.rings.push({ ring, t: 0, R: 2.6 * power });
    const v = new THREE.Vector3();
    for (let i = 0; i < 26; i++) {
      const a = Math.random() * TAU, s = 2.5 + Math.random() * 4.5;
      v.set(Math.cos(a) * s, 2.5 + Math.random() * 4, Math.sin(a) * s);
      this._debris(pos, v, 0.07 + Math.random() * 0.1, Math.random() < 0.5 ? 0x4a3020 : 0x2f6a24, 1.2 + Math.random());
    }
    this.sparksAt(pos, 18, 0xffe0a0, 6, 0.1, 0.5);
  }

  explosion(pos, radius = 5) {
    const g = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 1.3, 0.35), transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false }));
    g.position.copy(pos);
    this.scene.add(g);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.85, 1, 48), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 1.2, 0.5), transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2; ring.position.copy(pos); ring.position.y += 0.2;
    this.scene.add(ring);
    this.blasts.push({ g, ring, t: 0, R: radius });
    // debris & smoke
    const v = new THREE.Vector3();
    const tc = this.terrain ? [0x4a3020, 0x2f6a24, 0x241812, 0x6a5040] : [0x4a3020];
    for (let i = 0; i < 70; i++) {
      v.set((Math.random() - 0.5) * 2, Math.random() * 1.2 + 0.4, (Math.random() - 0.5) * 2).normalize().multiplyScalar(5 + Math.random() * radius * 2.4);
      this._debris(pos, v, 0.14 + Math.random() * 0.3, tc[(Math.random() * tc.length) | 0], 2 + Math.random() * 1.5, { bounce: 0.35 });
    }
    for (let i = 0; i < 22; i++) {
      v.set((Math.random() - 0.5) * 3, 2 + Math.random() * 3, (Math.random() - 0.5) * 3);
      this._debris(pos, v, 0.5 + Math.random() * 0.7, 0x2a2224, 1.8 + Math.random(), { grav: -0.15, smoke: true });
    }
    this.sparksAt(pos, 60, 0xffa030, radius * 2.2, 0.16, 0.9);
    const L = this.lights.find((l) => l.userData.t <= 0) || this.lights[0];
    L.position.copy(pos); L.position.y += 2; L.userData.t = 0.5; L.userData.base = 60 + radius * 8; L.distance = 40 + radius * 8;
  }

  bolt(x, z, groundY) {
    const pts = [];
    const top = groundY + 130;
    let px = x + (Math.random() - 0.5) * 20, pz = z + (Math.random() - 0.5) * 20;
    const N = 16;
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const jx = (Math.random() - 0.5) * 9 * (1 - t), jz = (Math.random() - 0.5) * 9 * (1 - t);
      pts.push(new THREE.Vector3(i === N ? x : px + (x - px) * t + jx, top + (groundY - top) * t, i === N ? z : pz + (z - pz) * t + jz));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const geo = new THREE.TubeGeometry(curve, 48, 0.28, 5, false);
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 3.4, 5), fog: false }));
    const glow = new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 1.3, 5, false), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 0.6, 1.6), transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    this.scene.add(mesh, glow);
    this.bolts.push({ mesh, glow, t: 0 });
    this.sparksAt(new THREE.Vector3(x, groundY + 0.3, z), 40, 0x9ab4ff, 12, 0.14, 0.5);
    this.dirtBurst(new THREE.Vector3(x, groundY, z), 20, [0x1a1210, 0x241812, 0x3a2a18]);
  }

  // ---- simulation ------------------------------------------------------------------------------
  update(dt) {
    this.time += dt;
    const T = this.terrain, m = this._m, q = this._q, e = this._e, s = this._s;
    for (let i = 0; i < MAXD; i++) {
      const d = this.D[i];
      if (d.life <= 0) continue;
      d.life -= dt;
      if (d.life <= 0) { m.makeScale(0, 0, 0); this.debrisMesh.setMatrixAt(i, m); continue; }
      d.v.y -= 9.8 * d.grav * dt;
      d.p.addScaledVector(d.v, dt);
      d.r.addScaledVector(d.w, dt);
      if (T && !d.smoke) {
        const h = T.heightAt(d.p.x, d.p.z);
        if (d.p.y < h + d.s * 0.5) {
          d.p.y = h + d.s * 0.5;
          if (d.v.y < 0) { d.v.y *= -d.bounce; d.v.x *= 0.6; d.v.z *= 0.6; d.w.multiplyScalar(0.5); }
          if (d.v.lengthSq() < 0.3) d.w.set(0, 0, 0);
        }
      }
      const f = d.life / d.max;
      const sc = d.smoke ? d.s * (2.2 - f) * clamp(f * 2, 0, 1) : d.s * clamp(d.life * 2, 0, 1);
      e.set(d.r.x, d.r.y, d.r.z); q.setFromEuler(e); s.setScalar(sc);
      m.compose(d.p, q, s);
      this.debrisMesh.setMatrixAt(i, m);
    }
    this.debrisMesh.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < MAXS; i++) {
      const p = this.S[i];
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) { m.makeScale(0, 0, 0); this.sparkMesh.setMatrixAt(i, m); continue; }
      p.v.y -= p.grav * dt;
      p.p.addScaledVector(p.v, dt);
      s.setScalar(p.s * clamp(p.life / p.max, 0, 1) * 1.4);
      m.compose(p.p, q.identity(), s);
      this.sparkMesh.setMatrixAt(i, m);
    }
    this.sparkMesh.instanceMatrix.needsUpdate = true;

    for (let i = this.blasts.length - 1; i >= 0; i--) {
      const b = this.blasts[i];
      b.t += dt;
      const u = b.t / 0.5;
      if (u >= 1) { this.scene.remove(b.g, b.ring); b.g.geometry.dispose(); b.g.material.dispose(); b.ring.geometry.dispose(); b.ring.material.dispose(); this.blasts.splice(i, 1); continue; }
      const e1 = 1 - (1 - u) * (1 - u);
      b.g.scale.setScalar(b.R * (0.25 + 0.85 * e1));
      b.g.material.opacity = (1 - u) * 0.95;
      b.ring.scale.setScalar(b.R * (0.4 + 1.9 * e1));
      b.ring.material.opacity = (1 - u) * 0.8;
    }
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.t += dt;
      const u = r.t / 0.4;
      if (u >= 1) { this.scene.remove(r.ring); r.ring.geometry.dispose(); r.ring.material.dispose(); this.rings.splice(i, 1); continue; }
      r.ring.scale.setScalar(r.R * (0.2 + 0.9 * (1 - (1 - u) * (1 - u))));
      r.ring.material.opacity = 0.75 * (1 - u);
    }
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i];
      b.t += dt;
      b.mesh.material.color.setRGB(3, 3.4, 5).multiplyScalar(1 - b.t / 0.3 > 0 ? (Math.random() < 0.4 ? 0.3 : 1) : 0);
      b.glow.material.opacity = 0.35 * Math.max(0, 1 - b.t / 0.3);
      if (b.t > 0.3) { this.scene.remove(b.mesh, b.glow); b.mesh.geometry.dispose(); b.glow.geometry.dispose(); this.bolts.splice(i, 1); }
    }
    for (const l of this.lights) {
      if (l.userData.t > 0) { l.userData.t -= dt; l.intensity = Math.max(0, l.userData.t / 0.5) * l.userData.base; } else l.intensity = 0;
    }
  }

  clear() {
    for (const d of this.D) d.life = 0;
    for (const p of this.S) p.life = 0;
    const m0 = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < MAXD; i++) this.debrisMesh.setMatrixAt(i, m0);
    for (let i = 0; i < MAXS; i++) this.sparkMesh.setMatrixAt(i, m0);
  }
}
