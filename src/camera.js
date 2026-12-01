import * as THREE from 'three';
import { clamp, lerp, smoothstep, wrapAngle } from './util.js';

const UP = new THREE.Vector3(0, 1, 0);

/**
 * Two cameras: a perspective one (address / walk / intro / putt, in the spirit of PGA 2K's
 * behind-the-golfer framing) and an orthographic isometric one that takes over when the ball is struck.
 */
export class CameraRig {
  constructor(aspect) {
    this.persp = new THREE.PerspectiveCamera(52, aspect, 0.25, 2200);
    this.ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 1800);
    this.active = this.persp;
    this.mode = 'address';
    this.look = new THREE.Vector3();
    this.pos = new THREE.Vector3();
    this.focus = new THREE.Vector3();       // what the sun-shadow & embers follow
    this.isoTarget = new THREE.Vector3();
    this.isoYaw = Math.PI / 4;
    this.isoSize = 26;
    this.isoSizeTarget = 26;
    this.aspect = aspect;
    this.shake = 0;
    this.introT = 0;
    this.introFrom = new THREE.Vector3();
    this.introLookFrom = new THREE.Vector3();
    this._a = new THREE.Vector3(); this._r = new THREE.Vector3(); this._p = new THREE.Vector3(); this._l = new THREE.Vector3();
    this.initialised = false;
    this.fovKick = 0;
  }

  resize(aspect) {
    this.aspect = aspect;
    this.persp.aspect = aspect; this.persp.updateProjectionMatrix();
    this._applyOrtho();
  }

  _applyOrtho() {
    const s = this.isoSize;
    this.ortho.left = -s * this.aspect; this.ortho.right = s * this.aspect; this.ortho.top = s; this.ortho.bottom = -s;
    this.ortho.updateProjectionMatrix();
  }

  setMode(mode, snap = false) {
    if (mode === this.mode) return;
    this.mode = mode;
    this.active = mode === 'flight' ? this.ortho : this.persp;
    if (snap) this.initialised = false;
  }

  kick(amount) { this.shake = Math.max(this.shake, amount); }

  /** Start the hole fly-over: from behind the green back to the tee box. */
  startIntro(cup, dirToCup) {
    this.mode = 'intro'; this.active = this.persp; this.introT = 0;
    const d = dirToCup;
    this.introFrom.set(cup.x + d.x * 22 + d.z * 14, cup.y + 16, cup.z + d.z * 22 - d.x * 14);
    this.introLookFrom.set(cup.x, cup.y + 2, cup.z);
  }

  /**
   * ctx: { ball, golfer, yaw, putter, cup, terrain, dt }
   */
  update(dt, ctx) {
    const { ball, golfer, yaw, putter, cup, terrain } = ctx;
    const A = this._a.set(Math.sin(yaw), 0, Math.cos(yaw));
    const R = this._r.set(-Math.cos(yaw), 0, Math.sin(yaw));
    let wantPos = this._p, wantLook = this._l;
    let k = 4.5;     // smoothing rate

    switch (this.mode) {
      case 'intro': {
        this.introT += dt;
        const u = smoothstep(0, 1, clamp(this.introT / 5.2, 0, 1));
        this._addressTargets(ball, A, R, putter, cup, wantPos, wantLook);
        const pos = this.introFrom.clone().lerp(wantPos, u);
        pos.y += Math.sin(u * Math.PI) * 10;
        const look = this.introLookFrom.clone().lerp(wantLook, u);
        this.pos.copy(pos); this.look.copy(look);
        this.persp.position.copy(pos); this.persp.lookAt(look);
        this.initialised = true;
        this.focus.copy(look);
        if (this.introT > 5.4) this.setMode('address');
        this.afterUpdate(dt, terrain);
        return;
      }
      case 'address':
      case 'swing':
        this._addressTargets(ball, A, R, putter, cup, wantPos, wantLook);
        if (this.mode === 'swing') wantPos.addScaledVector(A, 0.5);
        k = 5;
        break;
      case 'walk': {
        const gp = golfer.root.position;
        const fwd = this._l.set(Math.sin(golfer.travelYaw || yaw), 0, Math.cos(golfer.travelYaw || yaw));
        wantPos.set(gp.x - fwd.x * 8.5, gp.y + 5.2, gp.z - fwd.z * 8.5);
        wantLook = this._l.set(gp.x + fwd.x * 6, gp.y + 1.2, gp.z + fwd.z * 6);
        k = 2.6;
        break;
      }
      case 'celebrate': {
        const t = performance.now() * 0.00035;
        const c = cup;
        wantPos.set(c.x + Math.cos(t) * 7, c.y + 2.8, c.z + Math.sin(t) * 7);
        wantLook.set(c.x, c.y + 1.4, c.z);
        k = 3;
        break;
      }
      case 'flight':
        this._updateIso(dt, ctx);
        this.afterUpdate(dt, terrain);
        return;
      default: break;
    }

    if (!this.initialised) { this.pos.copy(wantPos); this.look.copy(wantLook); this.initialised = true; }
    else {
      const f = 1 - Math.exp(-k * dt);
      this.pos.lerp(wantPos, f);
      this.look.lerp(wantLook, 1 - Math.exp(-(k * 1.3) * dt));
    }
    this.persp.position.copy(this.pos);
    this.persp.lookAt(this.look);
    this.focus.copy(this.mode === 'walk' ? golfer.root.position : ball.pos);
    this.afterUpdate(dt, terrain);
  }

  _addressTargets(ball, A, R, putter, cup, outPos, outLook) {
    const B = ball.pos;
    if (putter) {
      outPos.set(B.x - A.x * 4.6 + R.x * 0.7, B.y + 1.7, B.z - A.z * 4.6 + R.z * 0.7);
      const toCup = Math.min(10, Math.hypot(cup.x - B.x, cup.z - B.z) * 0.7 + 1);
      outLook.set(B.x + A.x * toCup, B.y + 0.1, B.z + A.z * toCup);
    } else {
      outPos.set(B.x - A.x * 6.2 + R.x * 0.95, B.y + 2.5, B.z - A.z * 6.2 + R.z * 0.95);
      outLook.set(B.x + A.x * 32, B.y + 3.6, B.z + A.z * 32);
    }
  }

  _updateIso(dt, ctx) {
    const { ball } = ctx;
    // follow the ball with a slight lead, zoom out with altitude
    const t = this.isoTarget;
    const leadY = Math.max(0, ball.pos.y) * 0.35;
    const want = this._p.set(ball.pos.x, Math.max(ball.pos.y * 0.5, ball.pos.y - 2), ball.pos.z);
    if (!this.initialised) { t.copy(want); this.initialised = true; }
    t.lerp(want, 1 - Math.exp(-7 * dt));
    this.isoSizeTarget = clamp(18 + Math.max(0, ball.pos.y) * 0.55 + ball.vel.length() * 0.12, 20, 62);
    this.isoSize = lerp(this.isoSize, this.isoSizeTarget, 1 - Math.exp(-2.2 * dt));
    this._applyOrtho();
    const pitch = Math.atan(1 / Math.SQRT2) + 0.0;      // true isometric ≈ 35.264°
    const D = 220;
    const cx = Math.sin(this.isoYaw) * Math.cos(pitch), cz = Math.cos(this.isoYaw) * Math.cos(pitch), cy = Math.sin(pitch);
    this.ortho.position.set(t.x - cx * D, t.y + cy * D + leadY, t.z - cz * D);
    this.ortho.lookAt(t.x, t.y + leadY, t.z);
    this.pos.copy(this.ortho.position);
    this.focus.copy(t);
  }

  afterUpdate(dt, terrain) {
    // ground clearance + shake
    const cam = this.active;
    if (cam === this.persp && terrain) {
      const gh = terrain.heightAt(cam.position.x, cam.position.z);
      if (cam.position.y < gh + 0.9) cam.position.y = gh + 0.9;
    }
    if (this.shake > 0.001) {
      const s = this.shake;
      cam.position.x += (Math.random() - 0.5) * s; cam.position.y += (Math.random() - 0.5) * s; cam.position.z += (Math.random() - 0.5) * s;
      this.shake *= Math.exp(-8 * dt);
    }
    if (cam === this.persp) {
      const targetFov = 52 + this.fovKick;
      if (Math.abs(this.persp.fov - targetFov) > 0.01) { this.persp.fov = targetFov; this.persp.updateProjectionMatrix(); }
      this.fovKick *= Math.exp(-5 * dt);
    }
  }

  setIsoYawFromShot(shotYaw) {
    // camera looks along the shot direction rotated 45°, so the ball flies diagonally up-screen
    this.isoYaw = shotYaw + Math.PI / 4;
  }
}
