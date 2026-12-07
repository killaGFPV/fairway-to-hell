// The Blender-made golfer: every look builds, colours really change, the clips drive the body, feet stand on slopes, the club sits at the ball.
import * as THREE from 'three';
import { setVoxelDetail, makeVoxelMaterial } from '../src/voxel.js';
import { loadTestAssets } from './_assets.mjs';
import { getAsset } from '../src/assets.js';
import { Golfer, VS } from '../src/golfer.js';
import { OUTFITS, SKINS, HAIRS, CLUBSETS, sanitizeLook, randomLook, defaultLook } from '../src/looks.js';
import { CLUBS } from '../src/physics.js';
import { mulberry32 } from '../src/util.js';

setVoxelDetail(1);
await loadTestAssets(1);
let fails = 0;
const check = (n, ok, x = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!ok) fails++; };
const mat = makeVoxelMaterial();
const meshOf = (g, n) => g.body.meshes[n];
const colAt = (geo) => { const c = geo.attributes.vcol.array; let r = 0, g = 0, b = 0, n = 0; for (let i = 0; i < c.length; i += 4) { r += c[i]; g += c[i + 1]; b += c[i + 2]; n++; } return [r / n, g / n, b / n]; };

// ---- looks
check('looks: defaults, clamping and junk', JSON.stringify(sanitizeLook(null)) === JSON.stringify(defaultLook()) && sanitizeLook({ o: 99, s: -1, h: 'x', c: 2.7 }).c === 2 && sanitizeLook({ o: 99 }).o === 0);
check('there are plenty of colour variations', OUTFITS.length >= 8 && SKINS.length >= 4 && HAIRS.length >= 5 && CLUBSETS.length >= 6, `${OUTFITS.length} outfits x ${SKINS.length} skins x ${HAIRS.length} hairs x ${CLUBSETS.length} club sets`);
check('the first outfit is the reference golfer (white cap, sky-blue polo, white shorts)', OUTFITS[0].cap === 0xf4f4f0 && OUTFITS[0].shorts === 0xf2f2ee && (OUTFITS[0].polo & 0xff) > (OUTFITS[0].polo >> 16));
const rl = randomLook(mulberry32(5));
check('random looks are valid', JSON.stringify(sanitizeLook(rl)) === JSON.stringify(rl));

// ---- the asset exported from Blender
const asset = getAsset('golfer'), meta = asset.meta;
const clipNames = asset.gltf.animations.map((a) => a.name).sort();
check('the Blender file carries every clip', JSON.stringify(clipNames) === JSON.stringify(['bash', 'celebrate', 'strike_iron', 'strike_putter', 'strike_wood', 'swing_iron', 'swing_putter', 'swing_wood', 'walk']), clipNames.join());
check('clip lengths match what the game scrubs (backswing 24 frames, strike 49, walk 24, bash 19, celebrate 12 at 24 fps)', ['swing_wood:24', 'strike_wood:49', 'strike_putter:49', 'walk:24', 'bash:19', 'celebrate:12'].every((s) => { const [n, f] = s.split(':'); return Math.abs(asset.gltf.animations.find((a) => a.name === n).duration - f / 24) < 1e-3; }));
const need = ['root', 'hips', 'thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR', 'torso', 'head', 'shoulders', 'arms', 'armL', 'armR', 'forearmL', 'forearmR', 'club', 'clubhead', 'm_torso', 'm_head', 'm_armL', 'm_armR', 'm_foreL', 'm_foreR', 'm_thighL', 'm_shinL', 'm_footL'];
const g0 = new Golfer(mat, defaultLook());
check('the rig has all its joints and body parts', need.every((n) => g0.J[n]), need.filter((n) => !g0.J[n]).join());
check('the slot table covers the palette the game fills in', ['polo', 'trim', 'zip', 'belt', 'buckle', 'shorts', 'cap', 'shoe', 'shoe_acc', 'glove', 'skin', 'hair', 'eye', 'mouth', 'dark', 'strap'].every((n) => meta.slots[n] > 0) && ['grip', 'shaft', 'head', 'crown', 'accent'].every((n) => meta.clubSlots[n] > 0));
{
  let n = 0, magenta = 0;
  const corners = new Set();
  g0.root.traverse((o) => { if (o.isMesh) { const c = o.geometry.attributes.vcol; for (let i = 0; i < c.count; i++) { n++; corners.add(c.array[i * 4 + 3] & 3); if (c.array[i * 4] > 240 && c.array[i * 4 + 1] < 5 && c.array[i * 4 + 2] > 240) magenta++; } } });
  check('no vertex has an unknown palette slot (nothing is magenta) and the quad-corner data survived the export', magenta === 0 && corners.size === 4, `${n} vertices, corners ${[...corners].sort()}`);
}

// ---- every outfit / skin / hair / club set builds into finite geometry
let bad = 0, builds = 0;
const t0 = performance.now();
for (let o = 0; o < OUTFITS.length; o++) for (const [s, h, c] of [[0, 0, 0], [1, 1, 1], [2, 2, 2], [3, 3, 3], [0, 4, 4], [1, 5, 5]]) {
  const g = new Golfer(mat, { o, s, h, c }); builds++;
  g.root.traverse((m) => { if (m.isMesh) { const p = m.geometry.attributes.position.array; for (let i = 0; i < p.length; i++) if (!Number.isFinite(p[i])) { bad++; break; } if (!m.geometry.attributes.position.count) bad++; } });
  for (const id of ['DR', '5I', 'PT']) { g.setClub({ id }); g.update(1 / 60); if (!g.clubParts[g.kind].head.geometry.attributes.position.count) bad++; }
}
check(`${builds} different golfers all build into valid meshes`, bad === 0, `${((performance.now() - t0) / builds).toFixed(1)} ms each`);
const g1 = new Golfer(mat, { o: 0, s: 0, h: 0, c: 0 }), g2 = new Golfer(mat, { o: 0, s: 0, h: 0, c: 0 }), g3 = new Golfer(mat, { o: 1, s: 0, h: 0, c: 0 });
check('the same look is coloured once and shared', meshOf(g1, 'm_torso').geometry === meshOf(g2, 'm_torso').geometry && meshOf(g1, 'm_torso').geometry !== meshOf(g3, 'm_torso').geometry);
const blue = colAt(meshOf(g1, 'm_torso').geometry), red = colAt(meshOf(g3, 'm_torso').geometry);
check('the Azure polo is blue and the Ember polo is red', blue[2] > blue[0] * 1.5 && red[0] > red[2] * 1.5, `azure rgb ${blue.map((v) => v.toFixed(0))}  ember rgb ${red.map((v) => v.toFixed(0))}`);
const skinA = colAt(meshOf(new Golfer(mat, { o: 0, s: 0, h: 0, c: 0 }), 'm_foreR').geometry), skinD = colAt(meshOf(new Golfer(mat, { o: 0, s: 3, h: 0, c: 0 }), 'm_foreR').geometry);
check('skin tones differ (fair arm is much lighter than deep)', skinA[0] > skinD[0] * 1.5);
const gl = colAt(meshOf(g1, 'm_foreL').geometry), gr = colAt(meshOf(g1, 'm_foreR').geometry);
check('only the lead hand wears the glove (the left arm differs from the bare right arm)', Math.abs(gl[0] - gr[0]) + Math.abs(gl[1] - gr[1]) + Math.abs(gl[2] - gr[2]) > 3);
const h0 = colAt(meshOf(new Golfer(mat, { o: 0, s: 0, h: 0, c: 0 }), 'm_head').geometry), h5 = colAt(meshOf(new Golfer(mat, { o: 0, s: 0, h: 3, c: 0 }), 'm_head').geometry);
check('hair colour changes the head', Math.abs(h0[0] - h5[0]) + Math.abs(h0[1] - h5[1]) > 0.5);
const clubA = new Golfer(mat, { o: 0, s: 0, h: 0, c: 0 }), clubB = new Golfer(mat, { o: 0, s: 0, h: 0, c: 3 });
const ca = colAt(clubA.clubParts.wood.head.geometry), cb = colAt(clubB.clubParts.wood.head.geometry);
check('club sets recolour the clubs (pearl vs crimson head)', cb[0] > cb[2] * 1.4 && Math.abs(ca[1] - cb[1]) > 10, `pearl ${ca.map((v) => v.toFixed(0))} vs crimson ${cb.map((v) => v.toFixed(0))}`);
const gs = new Golfer(mat, { o: 0, s: 0, h: 0, c: 0 });
const oldTorso = meshOf(gs, 'm_torso').geometry;
gs.setLook({ o: 4, s: 2, h: 1, c: 2 });
check('setLook recolours every mesh live and the clubs too', meshOf(gs, 'm_torso').geometry !== oldTorso && JSON.stringify(gs.look) === JSON.stringify({ o: 4, s: 2, h: 1, c: 2 }) && gs.clubParts.wood.head.geometry === new Golfer(mat, { o: 4, s: 2, h: 1, c: 2 }).clubParts.wood.head.geometry);
const same = meshOf(gs, 'm_torso').geometry; gs.setLook({ o: 4, s: 2, h: 1, c: 2 }); check('...and setting the same look again does nothing', meshOf(gs, 'm_torso').geometry === same);

// ---- proportions: about a 1.8 m golfer standing on the ground
const g = new Golfer(mat, defaultLook());
g.setTerrain({ visualHeightAt: () => 0 }); g.update(0.016);
g.root.updateWorldMatrix(true, true);
const box = new THREE.Box3().setFromObject(g.root, true);
check('he is a normal-sized adult leaning over the ball (1.45-2.0 m tall at address), feet at ground level', box.min.y > -0.1 && box.min.y < 0.1 && box.max.y > 1.45 && box.max.y < 2.05, `${box.min.y.toFixed(2)} .. ${box.max.y.toFixed(2)} m`);

// ---- jointed legs
const ankleLocal = (golfer, i) => { const p = new THREE.Vector3(); golfer.root.updateWorldMatrix(true, true); golfer.legs[i].ankle.getWorldPosition(p); return golfer.hips.parent.worldToLocal(p); };
{
  const gg = new Golfer(mat, defaultLook());
  gg.setTerrain({ visualHeightAt: () => 0 }); gg.update(0.016);
  const a = ankleLocal(gg, 0);
  check('at address the ankle hangs a shoe-height above the ground', Math.abs(a.y - 2 * VS) < 0.012, `ankle y ${a.y.toFixed(3)} (want ${(2 * VS).toFixed(3)})`);
  const kneeP = new THREE.Vector3(); gg.legs[0].knee.getWorldPosition(kneeP);
  const kl = gg.hips.parent.worldToLocal(kneeP);
  check('the knee bends forward (in front of the hip-ankle line)', kl.z > a.z + 0.02, `knee z ${kl.z.toFixed(3)} ankle z ${a.z.toFixed(3)}`);
  const q = new THREE.Quaternion(); gg.legs[0].ankle.getWorldQuaternion(q);
  const pitch = Math.asin(new THREE.Vector3(0, 0, 1).applyQuaternion(q).y);
  check('the shoe is flat on the ground (no pitch)', Math.abs(pitch) < 0.05, pitch.toFixed(3) + ' rad');
}
{
  // walking, straight from the Blender clip: feet alternate, a foot is always down, none goes through the ground
  const gg = new Golfer(mat, defaultLook());
  gg.setTerrain({ visualHeightAt: () => 0 }); gg.walk(14);
  let minFoot = 1e9, planted = 0, frames = 0, maxStride = 0, flips = 0, lastSign = 0;
  for (let i = 0; i < 240; i++) {
    gg.update(1 / 60);
    const rel = ankleLocal(gg, 0).z - ankleLocal(gg, 1).z; maxStride = Math.max(maxStride, Math.abs(rel));
    const sg = Math.sign(rel); if (lastSign && sg !== lastSign) flips++; lastSign = sg || lastSign;
    if (i < 30) continue;                                   // let the blend from idle finish
    const sl = ankleLocal(gg, 0).y - 2 * VS, sr = ankleLocal(gg, 1).y - 2 * VS;
    minFoot = Math.min(minFoot, sl, sr);
    if (Math.min(sl, sr) < 0.03) planted++;
    frames++;
  }
  check('walking: the feet swing past each other (a real stride)', maxStride > 0.45 && flips >= 4, `max separation ${maxStride.toFixed(2)} m, ${flips} crossings in 4 s`);
  check('...a foot is always on the ground and none goes through it', planted === frames && minFoot > -0.03, `lowest foot ${minFoot.toFixed(3)} m`);
}
{
  const gg = new Golfer(mat, defaultLook());
  const slope = (x) => 0.35 * x;                              // 35 cm of height per metre sideways (steeper than any real lie)
  gg.setTerrain({ visualHeightAt: slope });
  gg.root.position.set(0, 0, 0); gg.setFacing(0);
  const feet = () => [0, 1].map((i) => { const p = new THREE.Vector3(); gg.root.updateWorldMatrix(true, true); gg.legs[i].ankle.getWorldPosition(p); return p; });
  const out = [];
  for (const id of ['DR', '7I', 'PT']) {
    gg.setClub({ id });
    for (let i = 0; i < 5; i++) gg.update(1 / 60);
    out.push([id, Math.max(...feet().map((p) => Math.abs((p.y - 2 * VS) - slope(p.x))))]);
  }
  check('on a slope each foot reaches its own ground, with every club and its stance (within 3 cm)', out.every(([, v]) => v < 0.03), out.map(([id, v]) => `${id} ${(v * 100).toFixed(1)} cm`).join(' / '));
  // the feet stay where the swing puts them: on flat ground the game changes nothing in the clip's legs
  const flat = new Golfer(mat, defaultLook()); flat.setClub({ id: 'DR' }); flat.setSwing(1); flat.update(1 / 60);
  const bare = new Golfer(mat, defaultLook()); bare.setClub({ id: 'DR' }); bare.setTerrain({ visualHeightAt: () => 0 }); bare.setSwing(1); bare.update(1 / 60);
  const dq = Math.max(...['thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR'].map((n) => flat.J[n].quaternion.angleTo(bare.J[n].quaternion)));
  check('on flat ground the legs are exactly the ones made in Blender', dq < 1e-3, `${dq.toExponential(1)} rad`);
}

// ---- the club head sits on the ground at the ball at address, for every club
{
  const out = [];
  for (const c of CLUBS) {
    const gg = new Golfer(mat, defaultLook()); gg.setClub(c); gg.setTerrain({ visualHeightAt: () => 0 });
    for (let i = 0; i < 30; i++) gg.update(1 / 60);
    gg.root.updateWorldMatrix(true, true);
    const part = gg.clubParts[gg.kind];
    const sole = new THREE.Box3().setFromObject(part.head, true).min.y;
    const p = gg.clubHeadWorld(new THREE.Vector3());
    out.push([c.id, sole, p.z - gg.standDist, gg.J.clubhead.getWorldPosition(new THREE.Vector3()).x - gg.ballX]);
  }
  check('every club: the sole of the head rests on the ground (±4 cm) and the head is at the ball (±10 cm ahead, ±2 cm along the line)', out.every(([id, y, z, x]) => Math.abs(y) < 0.04 && Math.abs(z) < 0.1 && Math.abs(x) < 0.02), out.map(([id, y, z, x]) => `${id} sole ${(y * 100).toFixed(1)}cm off ${(z * 100).toFixed(0)}/${(x * 100).toFixed(0)}cm`).join('  '));
}

// ---- the swing clip really is scrubbed by the swing meter
{
  const gg = new Golfer(mat, defaultLook()); gg.setClub({ id: '7I' }); gg.setTerrain({ visualHeightAt: () => 0 });
  const armRoll = (b, th) => { gg.setSwing(b, th); for (let i = 0; i < 40; i++) gg.update(1 / 60); return Math.abs(new THREE.Euler().setFromQuaternion(gg.J.arms.quaternion, 'XYZ').z); };
  const a0 = armRoll(0, 0), a5 = armRoll(0.5, 0), a1 = armRoll(1, 0), f1 = armRoll(0, 1);
  check('the arms swing back as the meter fills and through after impact', a1 > a5 + 0.3 && a5 > a0 + 0.2 && f1 > 1.0, `address ${a0.toFixed(2)}, half ${a5.toFixed(2)}, top ${a1.toFixed(2)}, finish ${f1.toFixed(2)} rad`);
  const b = new Golfer(mat, defaultLook()); b.setClub({ id: '7I' }); b.setTerrain({ visualHeightAt: () => 0 }); b.setSwing(0.5, 0);
  for (let i = 0; i < 40; i++) b.update(1 / 60);
  const t1 = b.J.torso.quaternion.clone();
  b.setSwing(1, 0); for (let i = 0; i < 40; i++) b.update(1 / 60);
  b.setSwing(0.5, 0); for (let i = 0; i < 40; i++) b.update(1 / 60);
  check('scrubbing is repeatable: back to the same meter value gives the same pose', b.J.torso.quaternion.angleTo(t1) < 0.01);
}

// ---- the golf bag and clubs on the move
{
  const gg = new Golfer(mat, defaultLook()); gg.setTerrain({ visualHeightAt: () => 0 });
  gg.setClub({ id: '7I' });
  for (let i = 0; i < 30; i++) gg.update(1 / 60);
  check('standing over the ball: the bag stands on the ground beside him (not on his back) and the club is in his hands', !gg.bagWorn.visible && gg.bagStand.visible && gg.clubParts.iron.shaft.visible && gg.clubParts.iron.head.visible);
  const bb = new THREE.Box3().setFromObject(gg.bagStand, true);
  check('...standing bag: on the ground, about a metre tall, to his side/back', Math.abs(bb.min.y) < 0.06 && bb.max.y > 0.9 && bb.max.y < 1.5, `${bb.min.y.toFixed(2)} .. ${bb.max.y.toFixed(2)} m`);
  gg.walk(14);
  for (let i = 0; i < 30; i++) { gg.walk(14); gg.update(1 / 60); }
  check('walking: the bag is on his back and the club goes in the bag (not held up in his hands)', gg.bagWorn.visible && !gg.bagStand.visible && !gg.clubParts.iron.shaft.visible);
  gg.root.updateWorldMatrix(true, true);
  const wb = new THREE.Box3().setFromObject(gg.bagWorn, true), tb = new THREE.Box3().setFromObject(meshOf(gg, 'm_torso'), true);
  check('...the bag rides behind the torso, its clubs sticking up past his shoulder', wb.min.z < tb.min.z + 0.05 && wb.max.y > tb.max.y - 0.1, `bag z ${wb.min.z.toFixed(2)}..${wb.max.z.toFixed(2)}, top ${wb.max.y.toFixed(2)} vs shoulders ${tb.max.y.toFixed(2)}`);
  // hands stay down while he walks (they used to be raised holding the club over the shoulder)
  let maxHand = -1e9, swing = [];
  for (let i = 0; i < 48; i++) {
    gg.walk(14); gg.update(1 / 60);
    gg.root.updateWorldMatrix(true, true);
    const hb = new THREE.Box3().setFromObject(meshOf(gg, 'm_foreL'), true);
    maxHand = Math.max(maxHand, hb.min.y);
    swing.push(new THREE.Euler().setFromQuaternion(gg.J.armL.quaternion, 'XYZ').x);
  }
  check('arms hang at his sides while walking (hands well below the shoulders, never raised)', maxHand < 1.0, `highest hand ${maxHand.toFixed(2)} m`);
  check('...and swing naturally against the stride (about ±0.5 rad)', Math.max(...swing) - Math.min(...swing) > 0.6, `swing range ${(Math.max(...swing) - Math.min(...swing)).toFixed(2)} rad`);
  gg.bash();
  for (let i = 0; i < 6; i++) { gg.walk(14); gg.update(1 / 60); }
  check('a bash on the move: bag stays on his back and the selected club comes out in his hands', gg.bagWorn.visible && gg.clubParts.iron.shaft.visible && gg.bashing);
  for (let i = 0; i < 90; i++) { gg.walk(14); gg.update(1 / 60); }
  check('...then it goes back in the bag and he walks on', gg.bagWorn.visible && !gg.clubParts.iron.shaft.visible && !gg.bashing);
  for (const id of ['DR', 'PW', 'SW']) { gg.setClub({ id }); gg.walk(14); gg.update(1 / 60); }
  check('any club can be selected on the move (the last one chosen is the one he bashes with)', gg.clubId === 'SW' && gg.kind === 'iron');
  gg.idle();
  for (let i = 0; i < 90; i++) gg.update(1 / 60);
  check('arriving at the ball: the bag is set down beside him and the club returns to his hands', !gg.bagWorn.visible && gg.bagStand.visible && gg.clubParts.iron.shaft.visible);
  gg.setLook({ o: 3, s: 1, h: 2, c: 2 });
  check('the bag is dressed in his outfit colours (both copies)', gg.bagStand.geometry === gg.bagWorn.geometry);
  const bagBlue = colAt(new Golfer(mat, { o: 0 }).bagWorn.geometry), bagRed = colAt(new Golfer(mat, { o: 1 }).bagWorn.geometry);
  check('...a blue outfit gets a blue bag, a red one a red bag', bagBlue[2] > bagBlue[0] && bagRed[0] > bagRed[2], `blue ${bagBlue.map((v) => v.toFixed(0))} red ${bagRed.map((v) => v.toFixed(0))}`);
}
// ---- the bag stays put on the ground while he swings, bashes and celebrates
{
  const gg = new Golfer(mat, defaultLook()); gg.setTerrain({ visualHeightAt: () => 0.3 });
  gg.setClub({ id: '7I' }); gg.root.position.set(5, 0.3, 7); gg.setFacing(1.1);
  const at = (o) => { gg.root.updateWorldMatrix(true, true); return o.getWorldPosition(new THREE.Vector3()); };
  const run = (n, f = () => {}) => { const ps = []; for (let i = 0; i < n; i++) { f(i); gg.update(1 / 60); ps.push(at(gg.bagStand)); } return ps; };
  const drift = (ps) => Math.max(...ps.map((p) => p.distanceTo(ps[0])));
  const idle = run(20);
  const base = idle[0], dist = Math.hypot(base.x - 5, base.z - 7);
  check('the bag stands on the ground near the golfer (not on him, not far off)', dist > 0.7 && dist < 1.6 && gg.bagStand.visible && Math.abs(base.y - 0.3 - 0.078) < 0.02, `${dist.toFixed(2)} m away, base at ${base.y.toFixed(3)}`);
  const backs = Math.hypot(base.x - 5, base.z - 7) > 0 && ((base.x - 5) * Math.cos(1.1) - (base.z - 7) * Math.sin(1.1));   // his left (+x local) component
  check('...out to his left side, clear of the ball and the swing', backs > 0.6, `${backs.toFixed(2)} m to his left`);
  const sw = [...run(30, () => gg.setSwing(0.7, 0)), ...run(30, () => gg.setSwing(1, 0)), ...run(40, (i) => gg.setSwing(1, Math.min(1, i / 25)))];
  check('through the swing the bag does not move', drift(sw.concat(idle)) < 1e-4 && gg.bagStand.visible, `drift ${drift(sw.concat(idle)).toExponential(1)} m`);
  gg.bash();
  const ba = run(60);
  check('through a bash the bag does not move', drift(ba.concat(idle)) < 1e-4 && gg.bagStand.visible);
  gg.idle(); run(60);
  gg.celebrate = true;
  const ce = run(120);
  check('while he celebrates (hopping about) the bag stays visible and does not move', drift(ce.concat(idle)) < 1e-4 && gg.bagStand.visible, `drift ${drift(ce.concat(idle)).toExponential(1)} m`);
  const jumped = Math.max(...Array.from({ length: 30 }, (_, i) => { gg.update(1 / 60); return gg.root.position.y; })) - 0.3;
  check('...even though he is jumping (so it is the bag that is held still, not the golfer)', jumped > 0.08, `he rose ${jumped.toFixed(2)} m`);
  const upright = new THREE.Vector3(0, 1, 0).applyQuaternion(gg.bagStand.getWorldQuaternion(new THREE.Quaternion()));
  check('...and it stays upright', upright.y > 0.999, `up.y ${upright.y.toFixed(4)}`);
  gg.celebrate = false; gg.setFacing(2.4); run(10);
  check('turning to a new aim does not drag it round', drift(run(5).concat(idle)) < 1e-4);
  // he walks off, the bag goes on his back, and when he arrives it is set down at the new spot
  for (let i = 0; i < 20; i++) { gg.walk(14); gg.root.position.x += 0.2; gg.update(1 / 60); }
  check('walking off: the bag goes on his back', gg.bagWorn.visible && !gg.bagStand.visible);
  gg.idle(); for (let i = 0; i < 90; i++) gg.update(1 / 60);
  const np = at(gg.bagStand);
  check('...and it is set down beside him where he stops', np.distanceTo(base) > 2 && Math.hypot(np.x - gg.root.position.x, np.z - gg.root.position.z) < 1.6);
}
// ---- what the game adds on top of a clip does not pile up while the clip stands still
{
  const gg = new Golfer(mat, defaultLook()); gg.setTerrain({ visualHeightAt: (x) => 0.2 * x });
  for (let i = 0; i < 10; i++) gg.update(1 / 60);
  gg.root.updateWorldMatrix(true, true);
  const at = () => { gg.root.updateWorldMatrix(true, true); return [gg.J.clubhead.getWorldPosition(new THREE.Vector3()), gg.J.footL.getWorldPosition(new THREE.Vector3()), gg.J.head.getWorldPosition(new THREE.Vector3())]; };
  const p0 = at();
  let far = 0;
  for (let i = 0; i < 600; i++) {
    if (i === 100) gg.flinch();
    gg.update(1 / 60); const p = at();
    far = Math.max(far, p[1].distanceTo(p0[1]), i < 100 || i > 125 ? p[0].distanceTo(p0[0]) : 0);      // (the hit doubles him over for a third of a second)
  }
  const p1 = at();
  check('standing at address for ten seconds (on a slope, taking a hit): the club only waggles, the feet stay put and he straightens up again', far < 0.06 && p1[1].distanceTo(p0[1]) < 1e-3 && p1[2].distanceTo(p0[2]) < 1e-3, `furthest ${(far * 100).toFixed(1)} cm`);
}
// ---- animation sanity: every mode keeps every bone finite
{
  const gg = new Golfer(mat, defaultLook()); gg.setTerrain({ visualHeightAt: () => 0 });
  const finite = () => { let ok = true; gg.root.traverse((o) => { if (![o.position.x, o.position.y, o.position.z, o.quaternion.x, o.quaternion.y, o.quaternion.z, o.quaternion.w].every(Number.isFinite)) ok = false; }); return ok; };
  let ok = true;
  gg.setSwing(0.5); for (let i = 0; i < 30; i++) { gg.update(1 / 60); ok = ok && finite(); }
  gg.setSwing(0, 1); for (let i = 0; i < 30; i++) { gg.update(1 / 60); ok = ok && finite(); }
  gg.bash(); for (let i = 0; i < 80; i++) { gg.update(1 / 60); ok = ok && finite(); }
  gg.celebrate = true; for (let i = 0; i < 60; i++) { gg.update(1 / 60); ok = ok && finite(); } gg.celebrate = false;
  gg.flinch(); for (let i = 0; i < 30; i++) { gg.update(1 / 60); ok = ok && finite(); }
  check('swing, follow-through, bash, celebration and flinch all stay finite', ok);
  check('the bash ends by itself and the golfer returns to idle', !gg.bashing);
  const bg = new Golfer(mat, defaultLook()); bg.setTerrain({ visualHeightAt: () => 0 }); bg.update(0.016);
  bg.root.updateWorldMatrix(true, true);
  const w0 = new THREE.Vector3(); bg.legs[1].ankle.getWorldPosition(w0);
  bg.bash(); let drift = 0;
  for (let i = 0; i < 60; i++) { bg.update(1 / 60); const p = new THREE.Vector3(); bg.root.updateWorldMatrix(true, true); bg.legs[1].ankle.getWorldPosition(p); drift = Math.max(drift, Math.hypot(p.x - w0.x, p.z - w0.z)); }
  check('during a bash the back foot stays planted (moves < 0.2 m)', drift < 0.2, drift.toFixed(3) + ' m');
  const hit = new Golfer(mat, defaultLook()); hit.setTerrain({ visualHeightAt: () => 0 }); hit.update(0.016);
  const rot0 = hit.J.torso.quaternion.clone(); hit.flinch(); hit.update(0.1);
  check('a flinch tilts the torso and then settles', hit.J.torso.quaternion.angleTo(rot0) > 0.05);
}

// ---- the club shafts are really there at every level of detail (a shaft thinner than the voxel grid used to vanish)
{
  const { readFileSync } = await import('node:fs');
  const { parseGLB } = await import('../src/assets.js');
  const { modelsDir } = await import('./_assets.mjs');
  const kinds = { wood: 17, iron: 15, putter: 14 };
  for (const lod of [0, 1, 2]) {
    const b = readFileSync(`${modelsDir}clubs.l${lod}.glb`);
    const gltf = await parseGLB(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
    const out = [];
    for (const [k, L] of Object.entries(kinds)) {
      let box = null; gltf.scene.traverse((o) => { if (o.isMesh && o.name === `m_${k}_shaft`) { o.geometry.computeBoundingBox(); box = o.geometry.boundingBox; } });
      // the part of the shaft below the grip (the grip is the top 24 cm): the visible silver tube
      out.push([k, box ? -box.min.y : 0, L * VS]);
    }
    check(`LOD ${lod}: every club's shaft runs its full length down to the head (not just the grip)`, out.every(([k, len, want]) => len > want * 0.93), out.map(([k, len, want]) => `${k} ${len.toFixed(2)}/${want.toFixed(2)} m`).join('  '));
  }
}
// ---- elbows: the arms bend, and the hands stay on the club through the whole swing
{
  const gg = new Golfer(mat, defaultLook()); gg.setClub({ id: '7I' }); gg.setTerrain({ visualHeightAt: () => 0 });
  const elbow = (s) => { const q = gg.J['forearm' + s].quaternion; return 2 * Math.acos(Math.min(1, Math.abs(q.w))); };       // bend of the elbow, radians
  const handGap = () => {
    gg.root.updateWorldMatrix(true, true);
    const top = new THREE.Vector3(), tip = new THREE.Vector3(); gg.J.club.getWorldPosition(top); gg.J.clubhead.getWorldPosition(tip);
    const axis = tip.clone().sub(top).normalize();
    let worst = 0;
    for (const s of ['L', 'R']) {
      const hand = gg.J['forearm' + s].localToWorld(new THREE.Vector3(0, -0.405, 0.012));       // the middle of the fist
      const v = hand.clone().sub(top), along = v.dot(axis), off = v.clone().addScaledVector(axis, -along).length();
      worst = Math.max(worst, off + (along < -0.02 || along > 0.3 ? 1 : 0));                      // on the shaft axis, within the grip (top 30 cm)
    }
    return worst;
  };  const sample = (b, th) => { gg.setSwing(b, th); for (let i = 0; i < 40; i++) gg.update(1 / 60); return { l: elbow('L'), r: elbow('R'), gap: handGap() }; };
  const addr = sample(0, 0), half = sample(0.5, 0), top = sample(1, 0), fin = sample(0, 1);
  check('at address the elbows have a soft bend (not locked straight)', addr.l > 0.2 && addr.r > 0.2 && addr.l < 1.2, `L ${addr.l.toFixed(2)} R ${addr.r.toFixed(2)} rad`);
  check('at the top the lead arm is long and the trail elbow folds; both fold at the finish', top.l < 0.6 && top.r > addr.r + 0.8 && fin.l > 1.0 && fin.r > 0.3, `lead/trail: address ${addr.l.toFixed(2)}/${addr.r.toFixed(2)}, top ${top.l.toFixed(2)}/${top.r.toFixed(2)}, finish ${fin.l.toFixed(2)}/${fin.r.toFixed(2)} rad`);
  const dn = []; gg.setSwing(1); for (let i = 0; i < 40; i++) gg.update(1 / 60);
  for (let b = 0.95; b >= -0.01; b -= 0.05) { gg.setSwing(Math.max(0, b), 0, true); gg.update(1 / 60); dn.push(handGap()); }
  check('...and through the downswing, where the two clips are mixed', Math.max(...dn) < 0.06, `worst ${(Math.max(...dn) * 100).toFixed(1)} cm`);
  check('both hands stay on the grip through the whole swing (within 4 cm of the shaft)', [addr, half, top, fin].every((s) => s.gap < 0.06), [addr, half, top, fin].map((s) => (s.gap * 100).toFixed(1) + ' cm').join(' / '));
  gg.walk(14); const bend = [];
  for (let i = 0; i < 60; i++) { gg.walk(14); gg.update(1 / 60); if (i > 25) bend.push(elbow('L')); }
  check('walking: relaxed, moving elbows (bend about 0.35-0.65 rad, changing with the arm swing)', Math.min(...bend) > 0.25 && Math.max(...bend) < 0.9 && Math.max(...bend) - Math.min(...bend) > 0.2, `${Math.min(...bend).toFixed(2)}..${Math.max(...bend).toFixed(2)} rad`);
  gg.idle(); gg.bash(); let maxB = 0, minB = 9;
  for (let i = 0; i < 20; i++) { gg.update(1 / 60); maxB = Math.max(maxB, elbow('R')); minB = Math.min(minB, elbow('R')); }
  check('a bash swings the club with bent elbows and both hands on it', maxB > 0.6 && handGap() < 0.08, `elbow up to ${maxB.toFixed(2)} rad`);
}
// ---- the swing follows the textbook (golfproguides.com, "The anatomy of a golf swing")
{
  const V = () => new THREE.Vector3();
  const mk = (id) => { const gg = new Golfer(mat, defaultLook()); gg.setClub({ id }); gg.setTerrain({ visualHeightAt: () => 0 }); gg.update(1 / 60); return gg; };
  const yawOf = (o) => { const x = V().set(1, 0, 0).applyQuaternion(o.getWorldQuaternion(new THREE.Quaternion())); return Math.atan2(-x.z, x.x); };      // turn about the vertical, + toward the target
  const read = (gg) => {
    gg.root.updateWorldMatrix(true, true);
    const f = (s) => gg.J['forearm' + s].localToWorld(V().set(0, -0.405, 0.012));
    const toe = V().set(0, 0, 1).applyQuaternion(gg.J.footR.getWorldQuaternion(new THREE.Quaternion()));
    return { head: gg.J.head.getWorldPosition(V()), hips: gg.J.hips.getWorldPosition(V()), hipTurn: yawOf(gg.J.hips), shTurn: yawOf(gg.J.torso), hands: f('L').add(f('R')).multiplyScalar(0.5),
      club: gg.J.clubhead.getWorldPosition(V()), grip: gg.J.club.getWorldPosition(V()), feet: ['L', 'R'].map((s) => gg.J['foot' + s].getWorldPosition(V())), heel: Math.asin(clamp1(-toe.y)),
      shoulders: gg.J.shoulders.getWorldPosition(V()), chest: V().set(0, 0, 1).applyQuaternion(gg.J.torso.getWorldQuaternion(new THREE.Quaternion())),
      elbowL: 2 * Math.acos(Math.min(1, Math.abs(gg.J.forearmL.quaternion.w))) };
  };
  const clamp1 = (v) => Math.max(-1, Math.min(1, v));
  const settle = (gg, b, th = 0, down = false, n = 40) => { gg.setSwing(b, th, down); for (let i = 0; i < n; i++) gg.update(1 / 60); return read(gg); };
  const cm = (v) => (v * 100).toFixed(1) + ' cm';
  const A = {}, T = {}, M = {}, I = {}, F = {};
  for (const id of ['DR', '7I', 'PT']) {
    const gg = mk(id);
    settle(gg, 0); gg.t = -1 / 60; A[id] = settle(gg, 0, 0, false, 1);      // address, at the middle of the little waggle he stands with
    T[id] = settle(gg, 1); settle(gg, 0.99, 0, true); M[id] = settle(gg, 0.6, 0, true); I[id] = settle(gg, 0, 0, true); F[id] = settle(gg, 0, 1, true);
  }
  const width = (id) => A[id].feet[0].x - A[id].feet[1].x;
  check('setup: feet about shoulder width apart, widest with the driver, narrowest with the putter', width('DR') > width('7I') && width('7I') > width('PT') && width('7I') > 0.3 && width('DR') < 0.55, ['DR', '7I', 'PT'].map((id) => `${id} ${cm(width(id))}`).join(', '));
  const ballAt = (id) => mk(id).ballX;
  check('setup: the ball is in the middle of the stance for an iron and forward (toward the lead heel) for the driver', Math.abs(ballAt('7I')) < 0.05 && ballAt('DR') > 0.09 && ballAt('DR') < width('DR') / 2, `iron ${cm(ballAt('7I'))}, driver ${cm(ballAt('DR'))} of ${cm(width('DR') / 2)}`);
  for (const id of ['DR', '7I']) {
    const a = A[id], t = T[id], m = M[id], i = I[id], f = F[id];
    check(`${id} backswing: a full shoulder turn against a quieter hip turn, the lead arm long, the hands at shoulder height or above`, t.shTurn < -1.3 && t.hipTurn < -0.5 && t.hipTurn > t.shTurn * 0.6 && t.elbowL < 0.6 && t.hands.y > t.shoulders.y - 0.05,
      `shoulders ${(-t.shTurn * 57.3).toFixed(0)} deg, hips ${(-t.hipTurn * 57.3).toFixed(0)} deg, lead elbow ${t.elbowL.toFixed(2)} rad, hands ${cm(t.hands.y - t.shoulders.y)} above the shoulders`);
    check(`${id} backswing: the weight moves to the back foot but stays inside it, and the head stays where it was`, t.hips.x < a.hips.x - 0.02 && t.hips.x > a.feet[1].x && t.head.distanceTo(a.head) < 0.04, `hips ${cm(t.hips.x - a.hips.x)}, head moved ${cm(t.head.distanceTo(a.head))}`);
    const hipsDone = (m.hipTurn - t.hipTurn) / (i.hipTurn - t.hipTurn), shDone = (m.shTurn - t.shTurn) / (i.shTurn - t.shTurn);
    check(`${id} transition: the hips go first (further into their turn than the shoulders) and the weight is already moving forward`, hipsDone > shDone + 0.08 && m.hips.x > t.hips.x + 0.02, `hips ${(hipsDone * 100).toFixed(0)}% / shoulders ${(shDone * 100).toFixed(0)}% of the way, hips ${cm(m.hips.x - t.hips.x)} toward the target`);
    check(`${id} impact: the club head is back at the ball, the head has not moved`, i.club.distanceTo(a.club) < 0.03 && i.head.distanceTo(a.head) < 0.04, `club head ${cm(i.club.distanceTo(a.club))} from address, head ${cm(i.head.distanceTo(a.head))}`);
    check(`${id} impact: weight on the lead foot, hips open, the back heel coming up`, i.hips.x > a.hips.x + 0.04 && i.hipTurn > 0.5 && i.hipTurn > i.shTurn + 0.2 && i.heel > 0.3, `hips ${cm(i.hips.x - a.hips.x)} toward the target and ${(i.hipTurn * 57.3).toFixed(0)} deg open (shoulders ${(i.shTurn * 57.3).toFixed(0)}), heel ${(i.heel * 57.3).toFixed(0)} deg up`);
    check(`${id} impact: the hands are further ahead of the club head than at address` + (id === '7I' ? ', the shaft leaning toward the target' : ''), (i.hands.x - i.club.x) > (a.hands.x - a.club.x) + 0.04 && (id !== '7I' || i.grip.x > i.club.x + 0.05),
      `hands ${cm(i.hands.x - i.club.x)} ahead (address ${cm(a.hands.x - a.club.x)})`);
    check(`${id} finish: facing the target, standing on the lead leg, the back foot up on its toe, the club over the shoulder`, f.chest.x > 0.85 && Math.abs(f.hips.x - f.feet[0].x) < 0.1 && f.heel > 0.9 && f.club.y > f.shoulders.y && f.hands.y > f.shoulders.y,
      `chest ${(Math.asin(clamp1(f.chest.x)) * 57.3).toFixed(0)} deg round, hips ${cm(f.hips.x - f.feet[0].x)} from the lead foot, heel ${(f.heel * 57.3).toFixed(0)} deg, club head ${cm(f.club.y - f.shoulders.y)} above the shoulders`);
  }
  {
    // the putt stays a pendulum: quiet body, quiet head
    const a = A.PT, t = T.PT, i = I.PT;
    check('putter: a pendulum from the shoulders, the head and the hips still, back to the ball at impact', t.head.distanceTo(a.head) < 0.01 && Math.abs(t.hipTurn) < 0.02 && i.club.distanceTo(a.club) < 0.01 && t.club.x < a.club.x - 0.3, `back ${cm(a.club.x - t.club.x)}, head ${cm(t.head.distanceTo(a.head))}, hips ${t.hipTurn.toFixed(3)} rad, at impact ${cm(i.club.distanceTo(a.club))} from address`);
  }
  {
    // any power: the downswing starts from where the backswing stopped and always arrives at the ball
    const out = [];
    for (const pw of [0.2, 0.45, 0.7, 1]) {
      const gg = mk('7I'); const top = settle(gg, pw);
      gg.setSwing(pw - 0.01, 0, true); gg.update(1 / 60); const first = read(gg);
      let jump = 0, last = first;
      for (let b = pw - 0.02; b > -0.005; b -= 0.01) { gg.setSwing(Math.max(0, b), 0, true); gg.update(1 / 60); const r = read(gg); jump = Math.max(jump, r.club.distanceTo(last.club)); last = r; }
      gg.setSwing(0, 0.001, true); gg.update(1 / 60); const th = read(gg);
      out.push([pw, first.hands.distanceTo(top.hands), last.club.distanceTo(A['7I'].club), jump, th.club.distanceTo(last.club)]);
    }
    check('from any power the downswing picks up where the backswing stopped, runs smoothly and ends at the ball', out.every(([pw, start, end, jump, th]) => start < 0.06 && end < 0.04 && jump < 0.35 && th < 0.06),
      out.map(([pw, start, end, jump, th]) => `${pw * 100}%: start ${cm(start)}, at the ball ${cm(end)}, biggest step ${cm(jump)}`).join('; '));
    const gg = mk('7I'); settle(gg, 0.6); const up = read(gg); settle(gg, 1); settle(gg, 0.99, 0, true); const dn = settle(gg, 0.6, 0, true);
    check('the way down is not the way up played backwards (the hips are ahead and the weight is forward)', dn.hipTurn > up.hipTurn + 0.15 && dn.hips.x > up.hips.x + 0.02, `hips ${((dn.hipTurn - up.hipTurn) * 57.3).toFixed(0)} deg further round, ${cm(dn.hips.x - up.hips.x)} further forward`);
    gg.setSwing(0.6); for (let i = 0; i < 60; i++) gg.update(1 / 60);
    check('a swing called off on the way down eases back into the backswing', read(gg).hands.distanceTo(up.hands) < 0.01);
  }
}
console.log(fails ? `\n${fails} FAILED` : '\nall golfer checks passed');
process.exit(fails ? 1 : 0);
