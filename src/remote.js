import * as THREE from 'three';
import { Golfer } from './golfer.js';
import { BALL_R } from './physics.js';
import { clamp, wrapAngle } from './util.js';

/**
 * A rival in the world: their golfer (a second Golfer driven by network poses), their ball, a floating name tag,
 * and the side-view camera that frames them for the picture-in-picture window.
 */

/** Cameras for the rival's window. Directions are relative to the golfer's own axes (+z = where he faces, +x = the aim line). */
export const PIP_VIEWS = [
  { id: 'side', label: 'Side view' },
  { id: 'line', label: 'Down the line' },
  { id: 'front', label: 'Three-quarter' },
];

/**
 * Position the camera for `view` around a golfer at `pos` facing `yaw`.
 * At address the golfer faces the ball and his +x axis points down the target line, so:
 *   side   = broadside to the swing (camera out on the ball side: the club sweeps across the screen)
 *   line   = looking along the target line from behind
 *   front  = a three-quarter angle from the ball side and slightly ahead
 * While walking, "side" is a true profile (camera off his shoulder) because his forward axis is the walking direction.
 */
export function sideCameraPose(pos, yaw, view = 'side', walking = false, out = { pos: new THREE.Vector3(), look: new THREE.Vector3() }) {
  const fx = Math.sin(yaw), fz = Math.cos(yaw);           // his facing
  const ax = Math.cos(yaw), az = -Math.sin(yaw);          // his local +x
  let cx, cz, dist = 6.4, h = 1.35;
  if (view === 'line') { cx = -ax; cz = -az; dist = 6.8; h = 1.5; }
  else if (view === 'front') { cx = fx * 0.75 + ax * 0.55; cz = fz * 0.75 + az * 0.55; dist = 6.4; h = 1.7; }
  else if (walking) { cx = ax; cz = az; dist = 7.5; h = 1.4; }
  else { cx = fx; cz = fz; dist = 6.4; h = 1.35; }
  const l = Math.hypot(cx, cz) || 1;
  out.pos.set(pos.x + (cx / l) * dist, pos.y + h, pos.z + (cz / l) * dist);
  out.look.set(pos.x + ax * 0.15, pos.y + 0.95, pos.z + az * 0.15);
  return out;
}

/**
 * Drive a Golfer from a received pose message. `rate` smooths the swing so 15 Hz updates read as a continuous motion.
 * Pure with respect to the game: only touches the golfer.
 */
export function applyPoseToGolfer(g, p, dt, smooth = { back: 0, through: 0 }) {
  if (p.cl && g.clubId !== p.cl) { g.clubId = p.cl; g.setClub({ id: p.cl }); }
  g.celebrate = !!p.cel;
  if (p.dead) g.dead = true; else if (g.dead) g.revive();
  if (g.bashing) return;                                              // let a bash play out (its timing is local)
  if (p.m === 'bash') { g.bash(); return; }
  if (p.m === 'swing') {
    const k = 1 - Math.exp(-dt * 28);
    smooth.back += (p.b - smooth.back) * k;
    smooth.through += (p.th - smooth.through) * k;
    g.setSwing(smooth.back, smooth.through, !!p.d);
  } else if (p.m === 'walk') { g.walk(p.ws || 12); smooth.back = smooth.through = 0; }
  else { g.idle(); smooth.back = smooth.through = 0; }
}

function nameTag(text, color) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const x = c.getContext('2d');
  x.font = 'bold 30px "Segoe UI", sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillStyle = 'rgba(12,4,6,.78)'; x.strokeStyle = color; x.lineWidth = 3;
  const w = Math.min(246, x.measureText(text).width + 30);
  x.beginPath(); x.roundRect(128 - w / 2, 8, w, 48, 12); x.fill(); x.stroke();
  x.fillStyle = color; x.fillText(text, 128, 33, 230);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, toneMapped: false }));
  s.scale.set(1.6, 0.4, 1); s.renderOrder = 10;
  return s;
}

export class RemotePlayer {
  /**
   * info: {id, name, color, look}. `mat` is the shared voxel material; the rival is dressed in their own look
   * (meshes for a look are built once and shared by everyone wearing it).
   */
  constructor(info, mat, scene) {
    this.id = info.id; this.name = info.name; this.color = info.color || '#ffc15a';
    this.mat = mat.clone(); this.mat.onBeforeCompile = mat.onBeforeCompile;
    this.golfer = new Golfer(this.mat, info.look);
    this.scene = scene;
    this.ballMesh = new THREE.Mesh(new THREE.IcosahedronGeometry(BALL_R * 1.5, 1), new THREE.MeshBasicMaterial({ color: new THREE.Color(this.color).multiplyScalar(2.2) }));
    this.tag = nameTag(this.name, this.color);
    this.tag.position.y = 2.35;
    this.golfer.root.add(this.tag);
    scene.add(this.golfer.root, this.ballMesh);
    this.pose = null; this.hole = -1;
    this.target = new THREE.Vector3(); this.ballTarget = new THREE.Vector3();
    this.smooth = { back: 0, through: 0 };
    this.visible = false; this.lastMsg = 0; this.view = 'side';
    this.setVisible(false);
  }

  setTerrain(t) { this.golfer.setTerrain(t); this.pose = null; this.visible = false; this.syncVisibility(); }
  setVisible(b) { this.visible = b; this.syncVisibility(); }

  /**
   * Show or hide the rival in the main view. They are hidden when they would stand on top of us (both golfers start on
   * the same tee, with balls on the same spot), and shown regardless while the rival window is being drawn (`force`).
   */
  syncVisibility(ourGolfer = null, ourBall = null, force = false) {
    const p = this.pose, r = this.golfer.root.position;
    const onTop = !force && ourGolfer && Math.hypot(r.x - ourGolfer.x, r.z - ourGolfer.z) < 3;
    const ballOnTop = !force && ourBall && Math.hypot(this.ballMesh.position.x - ourBall.x, this.ballMesh.position.z - ourBall.z) < 0.7;
    this.golfer.root.visible = this.visible && !onTop;
    this.ballMesh.visible = this.visible && !!p?.bh && !ballOnTop;
  }

  /** A pose message arrived (it carries the rival's hole number: they are only shown while on the same hole as us). */
  onPose(p, myHole, now = performance.now()) {
    this.lastMsg = now;
    const first = !this.pose || this.hole !== p.h;
    this.pose = p; this.hole = p.h;
    this.target.set(p.x, 0, p.z);
    this.ballTarget.set(p.bx, p.by, p.bz);
    if (first) {
      this.golfer.root.position.set(p.x, 0, p.z); this.golfer.setFacing(p.yw);
      this.ballMesh.position.copy(this.ballTarget);
      this.smooth.back = this.smooth.through = 0;
    }
    this.setVisible(p.h === myHole);
  }

  update(dt, ourGolfer = null, ourBall = null) {
    const p = this.pose;
    if (!p || !this.visible) { this.syncVisibility(); return; }
    const g = this.golfer, k = 1 - Math.exp(-dt * 14);
    const r = g.root.position;
    if (Math.hypot(r.x - this.target.x, r.z - this.target.z) > 40) { r.x = this.target.x; r.z = this.target.z; }       // teleport (new hole / respawn)
    r.x += (this.target.x - r.x) * k; r.z += (this.target.z - r.z) * k;
    g.root.rotation.y += wrapAngle(p.yw - g.root.rotation.y) * k;
    applyPoseToGolfer(g, p, dt, this.smooth);
    g.update(dt);
    const b = this.ballMesh.position;
    if (b.distanceTo(this.ballTarget) > 60) b.copy(this.ballTarget); else b.lerp(this.ballTarget, 1 - Math.exp(-dt * 20));
    this.tag.position.y = 2.35 + (p.dead ? -1.4 : 0);
    this.syncVisibility(ourGolfer, ourBall);
  }

  /** Where the rival stands (for LOD / culling and the camera). */
  get position() { return this.golfer.root.position; }

  /** Place `cam` for this rival. Returns false if there is nothing to show (not on this hole yet). */
  frame(cam, view = this.view) {
    if (!this.visible || !this.pose) return false;
    const g = this.golfer;
    const o = sideCameraPose(g.root.position, g.root.rotation.y, view, this.pose.m === 'walk');
    cam.position.copy(o.pos);
    cam.lookAt(o.look);
    return true;
  }

  dispose() {
    this.scene.remove(this.golfer.root, this.ballMesh);
    this.mat.dispose(); this.ballMesh.geometry.dispose(); this.ballMesh.material.dispose();
    this.tag.material.map.dispose(); this.tag.material.dispose();
  }
}
