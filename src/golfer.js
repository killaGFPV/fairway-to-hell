import * as THREE from 'three';
import { instantiate, recolor, getAsset } from './assets.js';
import { lerp, clamp } from './util.js';
import { sanitizeLook, defaultLook, lookKey, golferPalette, clubPalette } from './looks.js';

export const VS = 0.065;          // authored voxel size
export const BASH_TIME = 0.78;
export const BASH_IMPACT = 0.36;

const TAU = Math.PI * 2;
const X = new THREE.Vector3(1, 0, 0), Z = new THREE.Vector3(0, 0, 1);
const _q = new THREE.Quaternion();
const _mi = new THREE.Matrix4(), _one = new THREE.Vector3(1, 1, 1), _bp = new THREE.Vector3();
const Y = new THREE.Vector3(0, 1, 0);
// where the bag is set down, in his own frame (+x his left, +z forward): out to his left (away from the camera) and a little behind him, so it
// stands clear of his body, the swing and the ball, and in view of the address camera
const BAG_SPOT = [0.95, -0.6];
// the clips that cross-fade; each swing clip (address to the top) has a strike clip (the top, down to impact, on to the finish) mixed in over it
const CLIPS = ['swing_wood', 'swing_iron', 'swing_putter', 'walk', 'bash', 'celebrate'];
const STRIKE = { swing_wood: 'strike_wood', swing_iron: 'strike_iron', swing_putter: 'strike_putter' };
const smooth = (x, a, b) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

const _u = new THREE.Vector3(), _hx = new THREE.Vector3(), _kn = new THREE.Vector3(), _ya = new THREE.Vector3(), _za = new THREE.Vector3();
const _qP = new THREE.Quaternion(), _qT = new THREE.Quaternion(), _qS = new THREE.Quaternion(), _m = new THREE.Matrix4();
const _legs = [0, 1].map(() => ({ H: new THREE.Vector3(), A: new THREE.Vector3(), qT: new THREE.Quaternion(), qF: new THREE.Quaternion() }));

/** Where a joint is (p) and how it is turned (q) in the frame of its ancestor `stop`. */
function frameIn(obj, stop, p, q) {
  p.copy(obj.position); q.copy(obj.quaternion);
  for (let o = obj.parent; o && o !== stop; o = o.parent) { p.applyQuaternion(o.quaternion).add(o.position); q.premultiply(o.quaternion); }
}

/**
 * The golfer: a rig modelled and animated in Blender (blender/golfer.py), played back here.
 *   - clips from Blender move the body: a swing and a strike clip per club kind (scrubbed by the swing meter), walk, bash, celebrate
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
    for (const name of [...CLIPS, ...Object.values(STRIKE)]) {
      const a = this.mixer.clipAction(this.body.clips[name]);
      a.play(); a.paused = true; a.setEffectiveWeight(0);
      this.act[name] = a; this.w[name] = 0; this.tw[name] = 0;
    }
    this.snap = true;
    // the joints the game moves on top of the clips (legs on slopes, a flinch, the idle sway) with the pose the clips gave them: see update()
    this.own = ['thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR', 'torso', 'head', 'arms'].map((n) => ({ o: this.J[n], q: this.J[n].quaternion.clone() }));
    this.hipsY = this.hips.position.y;

    this.terrain = null;
    this.mode = 'idle';
    this.t = 0;
    this.back = 0; this.through = 0; this.down = false;
    this.from = 1;                                                // how far back the club was when the downswing began
    this.mix = 0; this.strikeT = 0;                               // how much of the strike clip is mixed in, and its frame
    this.walkSpeed = 0;
    this.walkPhase = 0;
    this.flinchT = 0;
    this.bashT = -1;
    this.celebrate = false;
    this.dead = false;
    this.kind = 'wood';
    this.posture = 0.45;
    this.standDist = 1.0; this.ballX = 0;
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
    this.posture = K.posture; this.tilt = K.tilt;
    this.standDist = K.standDist; this.ballX = K.ballX;           // the ball: this far in front of him, and this far toward the target from the middle of his stance
  }

  /**
   * Scrub the swing. back: how far the club is taken back (0 address .. 1 the top); `down` says it is on its way down to the ball (the
   * meter running back to 0), which is a different motion from the way up: the hips lead, the weight goes to the front foot, the wrists
   * hold their angle and the hands get to the ball before the club head. through: 0 impact .. 1 the finish.
   */
  setSwing(back, through = 0, down = false) {
    if (down && !this.down) this.from = clamp(back, 0.02, 1);
    else if (!down && through <= 0) this.from = 1;
    this.back = back; this.through = through; this.down = down; this.mode = 'swing';
  }
  idle() { if (this.mode !== 'bash') this.mode = 'idle'; this.back = 0; this.through = 0; this.down = false; }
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
    const sc = info[swingClip], st = info[STRIKE[swingClip]];
    times[swingClip] = sc.top * clamp(this.back, 0, 1) / fps;
    // the strike clip takes over on the way down. A downswing from less than the top joins it where its arms are as high as the backswing
    // got (st.match); a short swing only takes part of its body action (a chip is not hit with a drive's hip turn) and swings out of it
    // into the full finish
    const k = this.snap ? 1 : 1 - Math.exp(-dt * 14);
    if (this.mode === 'swing' && (this.through > 1e-4 || this.down)) {
      const full = putt ? 1 : 0.45 + 0.55 * smooth(this.from, 0.15, 0.75);
      if (this.through > 1e-4) {
        this.strikeT = st.impact + (st.frames - st.impact) * clamp(this.through, 0, 1);
        this.mix = lerp(full, 1, smooth(this.through, 0, 0.35));
      } else {
        const p = clamp(1 - this.back / this.from, 0, 1), m = st.match, i = this.from * (m.length - 1), i0 = Math.min(m.length - 2, Math.floor(i));
        this.strikeT = lerp(lerp(m[i0], m[i0 + 1], i - i0), st.impact, p);
        this.mix = full * smooth(p, 0, 0.35);
      }
    } else this.mix -= this.mix * k;
    times.walk = ((this.walkPhase % TAU) / TAU) * (info.walk.frames / fps);
    times.bash = clamp(this.bashT, 0, info.bash.frames / fps);
    times.celebrate = (this.t % (info.celebrate.frames / fps));
    if (this.mode === 'bash' && this.bashT >= BASH_TIME) { this.mode = 'idle'; this.bashT = -1; play = this.celebrate ? 'celebrate' : swingClip; }

    // cross-fade between clips (instantly on the first frame)
    let sum = 0;
    for (const name of CLIPS) { this.tw[name] = name === play ? 1 : 0; this.w[name] += (this.tw[name] - this.w[name]) * k; sum += this.w[name]; }
    this.snap = false;
    for (const name of CLIPS) {
      const a = this.act[name], s = this.act[STRIKE[name]];
      let w = sum > 0 ? this.w[name] / sum : 0;
      if (s) { const ws = w * this.mix; w -= ws; s.enabled = ws > 0.002; s.setEffectiveWeight(ws); s.time = this.strikeT / fps; }
      a.enabled = w > 0.002; a.setEffectiveWeight(w); a.time = times[name] || 0;
    }
    // the mixer only writes a joint when its clip value changed, so a joint the game turned last frame may still be turned: put the clips'
    // pose back first, and remember the new one
    for (const j of this.own) j.o.quaternion.copy(j.q);
    this.hips.position.y = this.hipsY;
    this.mixer.update(0);
    for (const j of this.own) j.q.copy(j.o.quaternion);
    this.hipsY = this.hips.position.y;

    // ---- world adaptation on top of the clip
    const J = this.J, torso = this.torso;
    const walking = this.w.walk > 0.5 || this.w.celebrate > 0.5;
    let ry = this.root.position.y, hL = 0, hR = 0;
    if (this.terrain) {
      hL = this._groundAt(0.1); hR = this._groundAt(-0.1);
      const jump = this.celebrate ? Math.abs(Math.sin(this.t * 9)) * 0.25 : 0;
      const target = (hL + hR) / 2 + jump;
      this.root.position.y = this.mode === 'walk' ? lerp(this.root.position.y, target, 1 - Math.exp(-dt * 30)) : target;
      ry = this.root.position.y - jump;
    } else this.root.position.y = this.celebrate ? Math.abs(Math.sin(this.t * 9)) * 0.25 : 0;

    if (this.terrain && !walking && !this.dead) this._plantFeet(ry);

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
    if (this.mode === 'idle' || (this.mode === 'swing' && !this.down && this.back < 0.02 && this.through < 0.02)) this.rigInner.quaternion.multiply(_q.setFromAxisAngle(Z, Math.sin(this.t * 1.4) * 0.015));

    if (this.dead) this.root.rotation.x = lerp(this.root.rotation.x, -1.45, 1 - Math.exp(-dt * 6));
  }

  /**
   * Stand on the real ground: the clips put the feet on a flat floor, so each foot is moved up or down to the ground beneath it and its
   * leg is solved again. The foot keeps the place and the turn the clip gave it (a wide stance, a heel coming up) and the knee keeps
   * bending the way the clip bent it; on flat ground nothing changes.
   */
  _plantFeet(ry) {
    const r = this.root, c = Math.cos(r.rotation.y), s = Math.sin(r.rotation.y), T = this.D.thigh, S = this.D.shin, R = T + S - 1e-4;
    let sink = 0;
    for (let i = 0; i < 2; i++) {
      const leg = this.legs[i], L = _legs[i];
      frameIn(leg.root, r, L.H, L.qT); frameIn(leg.ankle, r, L.A, L.qF);
      L.A.y += this.terrain.visualHeightAt(r.position.x + c * L.A.x + s * L.A.z, r.position.z - s * L.A.x + c * L.A.z) - ry;
      // a foot further down than the leg is long: the hips come down to it
      sink = Math.max(sink, L.H.y - L.A.y - Math.sqrt(Math.max(0, R * R - (L.A.x - L.H.x) ** 2 - (L.A.z - L.H.z) ** 2)));
    }
    sink = Math.min(sink, 0.1);
    this.hips.position.y -= sink;
    frameIn(this.hips, r, _u, _qP);
    for (let i = 0; i < 2; i++) {
      const leg = this.legs[i], L = _legs[i];
      L.H.y -= sink;
      _u.subVectors(L.A, L.H);
      const len = _u.length(), D = clamp(len, 0.12, R);
      _u.divideScalar(len || 1);
      _hx.set(1, 0, 0).applyQuaternion(L.qT); _hx.addScaledVector(_u, -_hx.dot(_u)).normalize();       // the knee's hinge, square to the leg
      const ca = clamp((T * T + D * D - S * S) / (2 * T * D), -1, 1);
      _kn.crossVectors(_u, _hx).multiplyScalar(Math.sqrt(1 - ca * ca)).addScaledVector(_u, ca);          // hip to knee
      _ya.copy(_kn).negate(); _za.crossVectors(_hx, _ya);
      _qT.setFromRotationMatrix(_m.makeBasis(_hx, _ya, _za));
      _ya.copy(_kn).multiplyScalar(T).addScaledVector(_u, -D).normalize(); _za.crossVectors(_hx, _ya);  // ankle to knee
      _qS.setFromRotationMatrix(_m.makeBasis(_hx, _ya, _za));
      leg.root.quaternion.copy(_qP).invert().multiply(_qT);
      leg.knee.quaternion.copy(_qT).invert().multiply(_qS);
      leg.ankle.quaternion.copy(_qS).invert().multiply(L.qF);
    }
  }

  setFacing(yaw) { this.root.rotation.y = yaw; }

  /** World position of the middle of the club head, used for impact effects. */
  clubHeadWorld(out) {
    this.root.updateWorldMatrix(true, true);
    return this.clubParts[this.kind].head.localToWorld(out.set(0.12, -0.1, 0.05));
  }
}
