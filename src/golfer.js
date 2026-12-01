import * as THREE from 'three';
import { instantiate, recolor, getAsset } from './assets.js';
import { lerp, clamp } from './util.js';
import { sanitizeLook, defaultLook, lookKey, golferPalette, clubPalette } from './looks.js';

export const VS = 0.065;          // authored voxel size
export const BASH_TIME = 0.78;
export const BASH_IMPACT = 0.36;

const TAU = Math.PI * 2;
const X = new THREE.Vector3(1, 0, 0), Z = new THREE.Vector3(0, 0, 1);
const _q = new THREE.Quaternion(), _e = new THREE.Euler();
const _mi = new THREE.Matrix4(), _one = new THREE.Vector3(1, 1, 1), _bp = new THREE.Vector3();
const Y = new THREE.Vector3(0, 1, 0);
// where the bag is set down, in his own frame (+x his left, +z forward): out to his left (away from the camera) and a little behind him, so it
// stands clear of his body, the swing and the ball, and in view of the address camera
const BAG_SPOT = [0.95, -0.6];
const CLIPS = ['swing_wood', 'swing_iron', 'swing_putter', 'walk', 'bash', 'celebrate'];

/** Two-bone leg solver (the same maths blender/golfer.py bakes into the clips): ankle `fz` forward and `dy` below the hip. */
function solveLeg(T, S, fz, dy, footPitch) {
  const D = clamp(Math.hypot(fz, dy), 0.12, T + S - 1e-4);
  const delta = Math.atan2(fz, dy);
  const alpha = Math.acos(clamp((T * T + D * D - S * S) / (2 * T * D), -1, 1));
  const beta = Math.acos(clamp((S * S + D * D - T * T) / (2 * S * D), -1, 1));
  const a = delta + alpha, b = delta - beta;                 // thigh and shin angles from vertical (forward positive); the knee points forward
  return [-a, a - b, b + footPitch];
}

/**
 * The golfer: a rig modelled and animated in Blender (blender/golfer.py), played back here.
 *   - clips from Blender move the body: a swing clip per club kind (scrubbed by the swing meter), walk, bash, celebrate
 *   - the game adds what depends on the world: standing on slopes (feet are planted on the real terrain), flinching
 * Colours come from a "look" (looks.js) applied to the model's palette slots.
 */
export class Golfer {
  constructor(material, look = defaultLook()) {
    this.mat = material;
    this.look = sanitizeLook(look);
    const asset = getAsset('golfer');
    const meta = this.meta = asset.meta;
    this.D = meta.dims;
    this.body = instantiate('golfer', golferPalette(this.look, meta.slots), 'g' + lookKey(this.look), material);
    this.J = this.body.joints;
    this.root = new THREE.Group();
    this.root.add(this.body.root);
    this.hips = this.J.hips; this.head = this.J.head; this.torso = this.J.torso; this.rigInner = this.J.arms;
    this.legs = ['L', 'R'].map((s) => ({ root: this.J['thigh' + s], knee: this.J['shin' + s], ankle: this.J['foot' + s] }));

    // clubs: one shaft + head per kind, hung from the hands and swapped by setClub
    this.clubInst = instantiate('clubs', clubPalette(this.look, meta.clubSlots), 'c' + this.look.c, material);
    this.clubParts = {};
    for (const k of Object.keys(meta.kinds)) {
      const shaft = this.clubInst.meshes[`m_${k}_shaft`], head = this.clubInst.meshes[`m_${k}_head`];
      shaft.removeFromParent(); head.removeFromParent();
      this.clubParts[k] = { shaft, head };
    }

    // the golf bag: carried on his back while he walks; when he stops he sets it down on the ground beside him and it stays there (see _standBag)
    this.bagWorn = this.body.meshes.m_bag;
    this.bagStand = new THREE.Mesh(this.bagWorn.geometry, material);
    this.bagStand.castShadow = true;
    this.root.add(this.bagStand);
    this.bagAt = null;                                            // { x, z, yaw, h, rx, rz }: where it stands in the world
    this.bagStand.visible = false;
    this.carryT = 0;                                              // > 0 while walking (refreshed by walk())

    this.mixer = new THREE.AnimationMixer(this.body.root);
    this.act = {}; this.w = {}; this.tw = {};
    for (const name of CLIPS) {
      const a = this.mixer.clipAction(this.body.clips[name]);
      a.play(); a.paused = true; a.setEffectiveWeight(0);
      this.act[name] = a; this.w[name] = 0; this.tw[name] = 0;
    }
    this.snap = true;

    this.terrain = null;
    this.mode = 'idle';
    this.t = 0;
    this.back = 0; this.through = 0;
    this.walkSpeed = 0;
    this.walkPhase = 0;
    this.flinchT = 0;
    this.bashT = -1;
    this.celebrate = false;
    this.dead = false;
    this.kind = 'wood';
    this.posture = 0.45;
    this.standDist = 1.0;
    this.travelYaw = 0;
    this.clubId = 'DR';
    this.setClub({ id: 'DR' });
    this.update(0);
  }

  /** Change outfit / skin / hair / clubs on the fly. */
  setLook(look) {
    look = sanitizeLook(look);
    if (lookKey(look) === lookKey(this.look)) return;
    this.look = look;
    recolor('golfer', this.body, golferPalette(look, this.meta.slots), 'g' + lookKey(look));
    recolor('clubs', this.clubInst, clubPalette(look, this.meta.clubSlots), 'c' + look.c);
    this.bagStand.geometry = this.bagWorn.geometry;
  }

  setTerrain(t) { this.terrain = t; this.bagAt = null; }

  /**
   * The bag standing on the ground. It is a child of the root (so it follows the golfer's visibility) but its transform cancels the root's, which
   * keeps it fixed in the world: it does not turn with his stance, sink with the swing or hop when he celebrates. It is set down the first time
   * he is not carrying it, and picked up again when he walks (or when he has been moved somewhere else, e.g. the next hole).
   */
  _standBag(carrying) {
    const bag = this.bagStand, r = this.root;
    let a = this.bagAt;
    if (carrying || (a && Math.hypot(r.position.x - a.rx, r.position.z - a.rz) > 3)) a = this.bagAt = null;
    if (carrying) { bag.visible = false; return; }
    if (!a) {
      const yaw = r.rotation.y, c = Math.cos(yaw), s = Math.sin(yaw), x = r.position.x + c * BAG_SPOT[0] + s * BAG_SPOT[1], z = r.position.z - s * BAG_SPOT[0] + c * BAG_SPOT[1];
      a = this.bagAt = { x, z, yaw, h: this.terrain ? this.terrain.visualHeightAt(x, z) : r.position.y, rx: r.position.x, rz: r.position.z };
    }
    _mi.compose(r.position, r.quaternion, _one).invert();
    bag.position.set(a.x, a.h + 0.078, a.z).applyMatrix4(_mi);
    bag.quaternion.setFromAxisAngle(Y, a.yaw).premultiply(_q.copy(r.quaternion).invert());
    bag.visible = true;
  }

  /** Swap the club in his hands and read how far from the ball he stands (measured in Blender for that club kind). */
  setClub(club) {
    this.clubId = club.id;
    const kind = club.id === 'PT' ? 'putter' : club.id === 'DR' || club.id === '3W' ? 'wood' : 'iron';
    if (this.clubShown !== kind) {
      if (this.clubShown) { this.clubParts[this.clubShown].shaft.removeFromParent(); this.clubParts[this.clubShown].head.removeFromParent(); }
      this.J.club.add(this.clubParts[kind].shaft); this.J.clubhead.add(this.clubParts[kind].head);
      this.clubShown = kind;
    }
    this.kind = kind;
    const K = this.meta.kinds[kind];
    this.posture = K.posture; this.tilt = K.tilt; this.standDist = K.standDist;
  }

  setSwing(back, through = 0) { this.back = back; this.through = through; this.mode = 'swing'; }
  idle() { if (this.mode !== 'bash') this.mode = 'idle'; this.back = 0; this.through = 0; }
  walk(speed) { if (this.mode !== 'bash') this.mode = 'walk'; this.walkSpeed = speed; this.carryT = 1.1; }
  bash() { this.bashT = 0; this.mode = 'bash'; }
  get bashing() { return this.mode === 'bash'; }
  /** True while the club is travelling through the strike zone (spawn trails/sparks). */
  get bashSwinging() { return this.mode === 'bash' && this.bashT > BASH_IMPACT - 0.12 && this.bashT < BASH_IMPACT + 0.06; }
  flinch() { this.flinchT = 0.35; }
  die() { this.dead = true; }
  revive() { this.dead = false; this.root.rotation.x = 0; this.root.position.y = 0; this.mode = 'idle'; this.bashT = -1; }

  /** World-space ground height under each foot (visible voxel tops) so the legs plant on the real terrain. */
  _groundAt(lx) {
    const r = this.root, y = r.rotation.y, c = Math.cos(y), s = Math.sin(y);
    const x = r.position.x + c * lx, z = r.position.z - s * lx;
    return this.terrain.visualHeightAt(x, z);
  }

  snapY() {
    if (!this.terrain) return;
    this.root.position.y = (this._groundAt(0.1) + this._groundAt(-0.1)) / 2;
  }

  update(dt) {
    this.t += dt;
    this.carryT = Math.max(0, this.carryT - dt);
    const putt = this.kind === 'putter';

    // ---- which Blender clip plays, and where in it
    const swingClip = 'swing_' + this.kind;
    let play = swingClip;
    const times = {};
    if (this.celebrate) play = 'celebrate';
    else if (this.mode === 'walk') play = 'walk';
    else if (this.mode === 'bash') play = 'bash';
    if (this.mode === 'bash') this.bashT += dt;
    if (this.mode === 'walk') this.walkPhase += dt * (4 + this.walkSpeed * 0.9);
    const info = this.meta.clips, fps = info[swingClip].fps;
    const sc = info[swingClip];
    times[swingClip] = (this.through > 1e-4 ? sc.follow + (sc.frames - sc.follow) * clamp(this.through, 0, 1) : sc.top * clamp(this.back, 0, 1)) / fps;
    times.walk = ((this.walkPhase % TAU) / TAU) * (info.walk.frames / fps);
    times.bash = clamp(this.bashT, 0, info.bash.frames / fps);
    times.celebrate = (this.t % (info.celebrate.frames / fps));
    if (this.mode === 'bash' && this.bashT >= BASH_TIME) { this.mode = 'idle'; this.bashT = -1; play = this.celebrate ? 'celebrate' : swingClip; }

    // cross-fade between clips (instantly on the first frame)
    const k = this.snap ? 1 : 1 - Math.exp(-dt * 14);
    let sum = 0;
    for (const name of CLIPS) { this.tw[name] = name === play ? 1 : 0; this.w[name] += (this.tw[name] - this.w[name]) * k; sum += this.w[name]; }
    this.snap = false;
    for (const name of CLIPS) {
      const a = this.act[name], w = sum > 0 ? this.w[name] / sum : 0;
      a.enabled = w > 0.002; a.setEffectiveWeight(w); a.time = times[name];
    }
    this.mixer.update(0);

    // ---- world adaptation on top of the clip
    const J = this.J, hips = this.hips, torso = this.torso;
    const hipsY = hips.position.y, lunge = hips.position.z;
    const walking = this.w.walk > 0.5 || this.w.celebrate > 0.5;
    let ry = this.root.position.y, hL = 0, hR = 0;
    if (this.terrain) {
      hL = this._groundAt(0.1); hR = this._groundAt(-0.1);
      const jump = this.celebrate ? Math.abs(Math.sin(this.t * 9)) * 0.25 : 0;
      const target = (hL + hR) / 2 + jump;
      this.root.position.y = this.mode === 'walk' ? lerp(this.root.position.y, target, 1 - Math.exp(-dt * 30)) : target;
      ry = this.root.position.y - jump;
    } else this.root.position.y = this.celebrate ? Math.abs(Math.sin(this.t * 9)) * 0.25 : 0;

    if (this.terrain && !walking) {
      // plant each foot on the ground beneath it (the clip's legs assume flat ground)
      const T = this.D.thigh, S = this.D.shin, F = this.D.foot;
      const stance = this.mode === 'bash' ? 0.05 : putt ? 0.02 : 0.07, splay = this.mode === 'bash' ? 0.16 : 0.1;
      for (let i = 0; i < 2; i++) {
        const leg = this.legs[i], g = i === 0 ? hL : hR;
        const fz = stance - lunge * (i === 0 ? 0.25 : 1);
        const [a, kn, an] = solveLeg(T, S, fz, hipsY - (g - ry) - F, 0);
        leg.root.quaternion.setFromEuler(_e.set(a, 0, (i === 0 ? 1 : -1) * splay, 'XYZ'));
        leg.knee.quaternion.setFromEuler(_e.set(kn, 0, 0, 'XYZ'));
        leg.ankle.quaternion.setFromEuler(_e.set(an, 0, 0, 'XYZ'));
      }
    }

    // bag on his back while walking (also through a bash on the move), standing beside him otherwise; a club is only in his hands when he can use it
    const carrying = this.carryT > 0;
    this.bagWorn.visible = carrying; this._standBag(carrying);
    const inHand = this.mode !== 'walk';
    this.clubParts[this.kind].shaft.visible = this.clubParts[this.kind].head.visible = inHand;

    // the club head lies flat on the ground whatever the lean of the shaft
    J.clubhead.rotation.set(this.tilt, 0, 0);
    J.clubhead.position.y = -this.meta.kinds[this.kind].L * VS;

    // flinch (taking a hit) and a little life while standing still
    let flinch = 0;
    if (this.flinchT > 0) { this.flinchT -= dt; flinch = Math.sin((this.flinchT / 0.35) * Math.PI) * 0.45; }
    if (flinch) {
      torso.quaternion.premultiply(_q.setFromAxisAngle(X, -flinch));
      this.head.quaternion.premultiply(_q.setFromAxisAngle(X, flinch * 0.7));
    }
    if (this.mode === 'idle' || (this.mode === 'swing' && this.back < 0.02 && this.through < 0.02)) this.rigInner.quaternion.multiply(_q.setFromAxisAngle(Z, Math.sin(this.t * 1.4) * 0.015));

    if (this.dead) this.root.rotation.x = lerp(this.root.rotation.x, -1.45, 1 - Math.exp(-dt * 6));
  }

  setFacing(yaw) { this.root.rotation.y = yaw; }

  /** World position of the middle of the club head, used for impact effects. */
  clubHeadWorld(out) {
    this.root.updateWorldMatrix(true, true);
    return this.clubParts[this.kind].head.localToWorld(out.set(0.12, -0.1, 0.05));
  }
}
