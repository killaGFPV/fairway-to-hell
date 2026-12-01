// Rival golfers: the side-view camera framing, pose -> animation mapping, and the RemotePlayer lifecycle.
import * as THREE from 'three';
import { setVoxelDetail, makeVoxelMaterial } from '../src/voxel.js';
import { Golfer } from '../src/golfer.js';
import { RemotePlayer, applyPoseToGolfer, sideCameraPose, PIP_VIEWS } from '../src/remote.js';
import { wrapAngle } from '../src/util.js';
import { loadTestAssets } from './_assets.mjs';

// minimal DOM for the name-tag canvas
globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => new Proxy({}, { get: (_, k) => (k === 'measureText' ? () => ({ width: 80 }) : () => {}), set: () => true }) }) };
setVoxelDetail(1);
await loadTestAssets(1);

let fails = 0;
const check = (n, ok, x = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!ok) fails++; };
const near = (a, b, e = 1e-6) => Math.abs(a - b) < e;

// ---- stance exactly as the game computes it (updateGolferStance): aim yaw -> golfer position and facing
function stance(aimYaw, ball, standDist = 1.0) {
  const c = Math.cos(aimYaw), s = Math.sin(aimYaw), Rx = -c, Rz = s;
  return { pos: new THREE.Vector3(ball.x - Rx * standDist, 0, ball.z - Rz * standDist), yaw: Math.atan2(Rx, Rz), aim: new THREE.Vector3(Math.sin(aimYaw), 0, Math.cos(aimYaw)), ball };
}
const proj = (cam, p) => { const v = p.clone().project(cam); return v; };

for (const aimYaw of [0, 0.7, -2.1, 3]) {
  const ball = new THREE.Vector3(10, 0, 20), st = stance(aimYaw, ball);
  const cam = new THREE.PerspectiveCamera(40, 300 / 190, 0.2, 500);
  const toBall = new THREE.Vector3().subVectors(ball, st.pos).setY(0).normalize();
  for (const view of ['side', 'line', 'front']) {
    const o = sideCameraPose(st.pos, st.yaw, view, false);
    cam.position.copy(o.pos); cam.lookAt(o.look); cam.updateMatrixWorld(); cam.updateProjectionMatrix();
    const dir = new THREE.Vector3(o.pos.x - st.pos.x, 0, o.pos.z - st.pos.z).normalize();
    const golfer = proj(cam, st.pos.clone().setY(1)), ballP = proj(cam, ball.clone().setY(0.1));
    const inFrame = (v) => Math.abs(v.x) < 0.9 && Math.abs(v.y) < 0.9 && v.z < 1;
    if (view === 'side') {
      check(`side view @aim ${aimYaw}: camera is square to the target line (broadside to the swing)`, near(dir.dot(st.aim), 0, 1e-6), 'dot ' + dir.dot(st.aim).toFixed(3));
      check('  ...on the ball side, so golfer and ball are both in frame', dir.dot(toBall) > 0.99 && inFrame(golfer) && inFrame(ballP));
    } else if (view === 'line') {
      check(`down-the-line @aim ${aimYaw}: camera sits behind along the target line`, near(dir.dot(st.aim), -1, 1e-6));
      check('  ...golfer in frame', inFrame(golfer));
    } else check(`three-quarter @aim ${aimYaw}: ahead of and beside the golfer, in frame`, dir.dot(st.aim) > 0.3 && dir.dot(toBall) > 0.5 && inFrame(golfer));
  }
}
{
  // walking: true profile off his shoulder (perpendicular to his heading)
  const yaw = 1.0, pos = new THREE.Vector3(0, 0, 0);
  const o = sideCameraPose(pos, yaw, 'side', true);
  const heading = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw)), dir = new THREE.Vector3(o.pos.x, 0, o.pos.z).normalize();
  check('walking side view is a profile (perpendicular to the way he walks)', near(dir.dot(heading), 0, 1e-6));
  check('every view is listed with a label', PIP_VIEWS.length === 3 && PIP_VIEWS.every((v) => v.id && v.label));
  const cam = new THREE.PerspectiveCamera(); const o2 = sideCameraPose({ x: 5, y: 12, z: 5 }, 0, 'side');
  check('the camera follows the golfer up and down hills', o2.pos.y > 12 && o2.look.y > 12 && o2.look.y < o2.pos.y);
}

// ---- pose -> animation
const mat = makeVoxelMaterial();
const lookA = { o: 2, s: 1, h: 3, c: 4 };
{
  const donor = new Golfer(mat, lookA), g = new Golfer(mat, lookA), sm = { back: 0, through: 0 };
  check('two golfers with the same look share one set of meshes (no second voxel build)', g.body.meshes.m_thighL.geometry === donor.body.meshes.m_thighL.geometry && g.body.meshes.m_head.geometry === donor.body.meshes.m_head.geometry);
  applyPoseToGolfer(g, { m: 'swing', b: 0.8, th: 0, cl: 'DR' }, 1 / 15, sm);
  check('a swing pose starts moving the backswing', g.mode === 'swing' && g.back > 0 && g.back < 0.8, 'back ' + g.back.toFixed(2));
  for (let i = 0; i < 20; i++) applyPoseToGolfer(g, { m: 'swing', b: 0.8, th: 0, cl: 'DR' }, 1 / 60, sm);
  check('...and converges on the received value', near(g.back, 0.8, 0.02), 'back ' + g.back.toFixed(3));
  applyPoseToGolfer(g, { m: 'swing', b: 0, th: 0.6, cl: 'DR' }, 1 / 60, sm);
  for (let i = 0; i < 30; i++) applyPoseToGolfer(g, { m: 'swing', b: 0, th: 0.6, cl: 'DR' }, 1 / 60, sm);
  check('follow-through arrives', near(g.through, 0.6, 0.03) && g.back < 0.05);
  applyPoseToGolfer(g, { m: 'walk', ws: 14, cl: 'DR' }, 1 / 60, sm);
  check('a walking pose walks at the reported speed', g.mode === 'walk' && g.walkSpeed === 14 && sm.back === 0);
  applyPoseToGolfer(g, { m: 'idle', cl: 'DR' }, 1 / 60, sm);
  check('idle returns to idle', g.mode === 'idle' && g.back === 0);
  applyPoseToGolfer(g, { m: 'bash', cl: 'DR' }, 1 / 60, sm);
  check('a bash pose starts the bash animation', g.bashing);
  applyPoseToGolfer(g, { m: 'swing', b: 0.9, th: 0, cl: 'DR' }, 1 / 60, sm);
  check('a bash in progress is not interrupted by other poses', g.bashing);
  for (let i = 0; i < 70; i++) g.update(1 / 60);
  check('...and finishes by itself', !g.bashing);
  applyPoseToGolfer(g, { m: 'idle', cl: 'PT', cel: 1 }, 1 / 60, sm);
  check('club changes and celebration are mirrored', g.kind === 'putter' && g.celebrate === true && g.clubId === 'PT');
  applyPoseToGolfer(g, { m: 'idle', cl: 'PT', dead: 1 }, 1 / 60, sm);
  check('death is mirrored', g.dead === true);
  applyPoseToGolfer(g, { m: 'idle', cl: 'PT', dead: 0 }, 1 / 60, sm);
  check('...and so is coming back to life', g.dead === false && g.root.rotation.x === 0);
}

// ---- RemotePlayer
{
  const scene = new THREE.Scene();
  const flat = { visualHeightAt: () => 0, heightAt: () => 0 };
  const r = new RemotePlayer({ id: 'p2', name: 'Bob', color: '#7ab8ff', look: lookA }, mat, scene);
  r.setTerrain(flat);
  check('a rival is invisible until we hear from them', !r.golfer.root.visible && !r.ballMesh.visible);
  const pose = (o = {}) => ({ id: 'p2', h: 2, x: 30, z: 40, yw: 0.5, m: 'idle', b: 0, th: 0, ws: 0, cl: 'DR', bx: 31, by: 0.1, bz: 40, bs: 0, cel: 0, dead: 0, bh: 1, st: 1, ...o });
  r.onPose(pose(), 1);
  check('on a different hole they are not drawn in our world', !r.golfer.root.visible && !r.ballMesh.visible);
  check('...and there is no camera for them', r.frame(new THREE.PerspectiveCamera()) === false);
  r.onPose(pose(), 2);
  check('on the same hole they appear, standing exactly where they were first seen', r.golfer.root.visible && r.golfer.root.position.x === 30 && r.golfer.root.position.z === 40 && near(r.golfer.root.rotation.y, 0.5));
  r.update(1 / 60);
  check('and their ball shows too', r.ballMesh.visible && near(r.ballMesh.position.x, 31, 0.01));
  r.onPose(pose({ x: 33, z: 40, bh: 0 }), 2);
  for (let i = 0; i < 90; i++) r.update(1 / 60);
  check('movement is smoothed toward the latest position', near(r.golfer.root.position.x, 33, 0.05), r.golfer.root.position.x.toFixed(3));
  check('a hidden ball (holed / not placed) is hidden', !r.ballMesh.visible);
  r.onPose(pose({ x: 300, z: 400, bh: 1 }), 2);
  r.update(1 / 60);
  check('a far jump is a teleport, not a 400 m sprint', near(r.golfer.root.position.x, 300, 1));
  r.onPose(pose({ m: 'swing', b: 0.7, x: 300, z: 400 }), 2);
  for (let i = 0; i < 30; i++) r.update(1 / 60);
  check('a swing pose animates the rival', r.golfer.mode === 'swing' && r.golfer.back > 0.6);
  const cam = new THREE.PerspectiveCamera(40, 1.5, 0.2, 500);
  check('the side camera frames them', r.frame(cam) === true && cam.position.distanceTo(r.golfer.root.position) > 5 && cam.position.distanceTo(r.golfer.root.position) < 9);
  r.onPose(pose({ h: 3 }), 2);
  check('moving on to another hole hides them again', !r.golfer.root.visible);
  r.setTerrain(flat);
  check('a new hole resets the rival until they report in', !r.golfer.root.visible && r.pose === null);
  r.dispose();
  check('dispose removes them from the scene', scene.children.length === 0);
}

console.log(fails ? `\n${fails} FAILED` : '\nall remote-player checks passed');
process.exit(fails ? 1 : 0);



