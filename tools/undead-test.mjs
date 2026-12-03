// The undead, sculpted in Blender: every type and variant builds at every level of detail, the clips drive the right joints,
// distance picks the level, and the creature system plays it all.
import * as THREE from 'three';
import { setVoxelDetail, makeVoxelMaterial } from '../src/voxel.js';
import { loadTestAssets } from './_assets.mjs';
import { getAsset } from '../src/assets.js';
import { buildUndead, UNDEAD, undeadLevels, pickLod } from '../src/undead.js';
import { EnemySystem, ENEMY_TYPES } from '../src/enemies.js';

setVoxelDetail(1);
await loadTestAssets(1, ['zombie', 'brute', 'crawler', 'hound', 'wraith'], 1, [0, 1, 2]);
let fails = 0;
const check = (n, ok, x = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!ok) fails++; };
const mat = makeVoxelMaterial();

check('every creature type has a Blender model at three levels of detail', Object.keys(ENEMY_TYPES).every((t) => UNDEAD[t] && undeadLevels(t).join() === '0,1,2'));
for (const t of Object.keys(UNDEAD)) {
  const a = getAsset(`${UNDEAD[t].asset}:0`);
  const clips = a.gltf.animations.map((c) => c.name).sort().join();
  check(`${t}: Blender clips walk / attack / idle`, clips === 'attack,idle,walk', clips);
}

// ---- builds, colours, level of detail
let bad = 0, magenta = 0; const verts = {};
for (const [t, def] of Object.entries(UNDEAD)) {
  for (let v = 0; v < def.variants.length; v++) {
    const u = buildUndead(t, mat, v);
    for (const l of [0, 1, 2]) {
      u.setLod(l);
      let n = 0;
      u.root.traverse((o) => { if (o.isMesh) { const p = o.geometry.attributes.position, c = o.geometry.attributes.vcol; n += p.count; for (let i = 0; i < p.array.length; i++) if (!Number.isFinite(p.array[i])) bad++; for (let i = 0; i < c.count; i++) if (c.array[i * 4] > 240 && c.array[i * 4 + 1] < 5 && c.array[i * 4 + 2] > 240) magenta++; } });
      if (v === 0) (verts[t] ||= {})[l] = n;
    }
    u.anim({ phase: 1.2, timer: 0.3 }, 0.016, true, 0);
  }
}
check('all types, variants and levels build into finite geometry with no unpainted (magenta) voxels', bad === 0 && magenta === 0);
console.log('   vertices per level (0 / 1 / 2):', Object.entries(verts).map(([t, o]) => `${t} ${(o[0] / 1000).toFixed(0)}k/${(o[1] / 1000).toFixed(0)}k/${(o[2] / 1000).toFixed(0)}k`).join(' · '));
check('the finest level is real high-poly geometry (zombie > 70k vertices, 12x the coarsest)', verts.shambler[0] > 70000 && verts.shambler[0] > verts.shambler[2] * 12, `${verts.shambler[0]} vs ${verts.shambler[2]}`);
check('each level is lighter than the one before it', Object.values(verts).every((o) => o[0] > o[1] && o[1] > o[2]));
{
  const u = buildUndead('shambler', mat, 0);
  const geo0 = u.parts.m_torso.geometry;
  u.setLod(0); const hi = u.parts.m_torso.geometry; u.setLod(2); const lo = u.parts.m_torso.geometry;
  check('setLod swaps every body part to the other level (and back, without rebuilding)', hi !== lo && hi.attributes.position.count > lo.attributes.position.count * 4 && (u.setLod(0), u.parts.m_torso.geometry === hi));
  const lv = [0, 1, 2];
  check('distance picks the level: near = finest, mid = medium, far = coarsest', pickLod(lv, 4) === 0 && pickLod(lv, 18) === 1 && pickLod(lv, 60) === 2);
  check('hysteresis: no flicker around a boundary', pickLod(lv, 10.5, 0) === 0 && pickLod(lv, 9.5, 1) === 1 && pickLod(lv, 12, 0) === 1 && pickLod(lv, 8, 1) === 0);
  check('the frame-rate governor can push everything coarser (bias)', pickLod(lv, 4, undefined, 1) === 1 && pickLod(lv, 4, undefined, 2) === 2 && pickLod(lv, 60, undefined, 2) === 2);
  check('missing levels fall back to the nearest available one', pickLod([1, 2], 3) === 1 && pickLod([0], 80) === 0 && pickLod([0, 2], 15) === 2);
}

// ---- the zombie golfer follows the reference
const z0 = buildUndead('shambler', mat, 0), z1 = buildUndead('shambler', mat, 1);
const colAt = (m) => { const c = m.geometry.attributes.vcol.array; let r = 0, g = 0, b = 0, n = 0; for (let i = 0; i < c.length; i += 4) { r += c[i]; g += c[i + 1]; b += c[i + 2]; n++; } return [r / n, g / n, b / n]; };
const share = (m, f) => { const c = m.geometry.attributes.vcol.array; let n = 0, t = 0; for (let i = 0; i < c.length; i += 4) { t++; if (f(c[i], c[i + 1], c[i + 2])) n++; } return n / t; };
const arm = z0.parts.m_upperarmL;
const skin = colAt(z0.parts.m_thighL);
check('bright green skin (reference): the shins are green', (() => { const h = colAt(z0.parts.m_shinL); return h[1] > h[0] * 1.2 && h[1] > h[2] * 1.5; })());
check('the shirt is white in the reference variant and blue in another', share(z0.parts.m_torso, (r, g, b) => r > 150 && g > 150 && b > 140) > 0.2 && share(z1.parts.m_torso, (r, g, b) => b > r * 1.2 && b > 90) > 0.15);
check('khaki trousers', share(z0.parts.m_thighL, (r, g, b) => r > 120 && g > 95 && b < g * 0.8 && r > b * 1.35) > 0.25);
check('a red waistband', share(z0.parts.m_torso, (r, g, b) => r > 110 && g < 60 && b < 60) > 0.03);
check('grey hair over dark sides', share(z0.parts.m_head, (r, g, b) => Math.abs(r - g) < 14 && Math.abs(g - b) < 16 && r > 85 && r < 200) > 0.04 && share(z0.parts.m_head, (r, g, b) => r < 50 && g < 50 && b < 55) > 0.01);
check('wide white eyes and a red mouth', share(z0.parts.m_head, (r, g, b) => r > 200 && g > 200 && b > 190) > 0.01 && share(z0.parts.m_head, (r, g, b) => r > 130 && g < 50 && b < 50) > 0.003);
check('bandaged tan hands', share(z0.parts.m_forearmR, (r, g, b) => r > 110 && r < 190 && g > 80 && b < 110 && r > b * 1.4) > 0.1);
check('the right hand holds a golf club: a long thin forearm part (> 0.8 m of club) with a white head', (() => { z0.parts.m_forearmR.geometry.computeBoundingBox(); const bb = z0.parts.m_forearmR.geometry.boundingBox; return bb.max.z > 0.75 && share(z0.parts.m_forearmR, (r, g, b) => r > 200 && g > 200 && b > 190) > 0.02; })());
check('the brute towers over the zombie and carries no club', (() => { const b = buildUndead('brute', mat, 0); const bb = new THREE.Box3().setFromObject(b.root, true), zb = new THREE.Box3().setFromObject(z0.root, true); return bb.max.y > zb.max.y * 1.25 && b.parts.m_forearmR.geometry.boundingBox === null || (b.parts.m_forearmR.geometry.computeBoundingBox(), b.parts.m_forearmR.geometry.boundingBox.max.z < 0.3); })());
check('glowing eyes survive on the hound and wraith (glow bits)', ['hound', 'wraith'].every((t) => { const u = buildUndead(t, mat, 0); let g = 0; u.root.traverse((o) => { if (o.isMesh) { const c = o.geometry.attributes.vcol.array; for (let i = 3; i < c.length; i += 4) if ((c[i] >> 5) >= 6) g++; } }); return g > 20; }));

// ---- clips drive the creature
const joint = (u, n) => u.root.getObjectByName(n);
const angleX = (o) => new THREE.Euler().setFromQuaternion(o.quaternion, 'XYZ').x;
{
  const z = buildUndead('shambler', mat, 0), e = { phase: 0, timer: 0 }, samples = [];
  for (let i = 0; i < 60; i++) { e.phase += 0.2; e.timer += 0.016; z.anim(e, 0.016, true, 0); samples.push([angleX(joint(z, 'thighL')), angleX(joint(z, 'thighR')), angleX(joint(z, 'upperarmL'))]); }
  const L = samples.map((s) => s[0]), R = samples.map((s) => s[1]), range = (a) => Math.max(...a) - Math.min(...a);
  check('walking: the legs swing (about ±0.55 rad) in opposite directions', range(L) > 0.9 && range(R) > 0.9 && L.every((v, i) => Math.abs(v + R[i]) < 0.05), `thigh range ${range(L).toFixed(2)} rad`);
  check('...and the arms stay raised in front of the body (zombie pose)', samples.slice(20).every((s) => s[2] < -1.2 && s[2] > -1.7));
  for (let i = 0; i < 40; i++) { e.timer += 0.016; z.anim(e, 0.016, false, 0); }
  check('standing still: the legs settle (idle clip)', Math.abs(angleX(joint(z, 'thighL'))) < 0.05);
  const at = (p) => { for (let i = 0; i < 30; i++) z.anim(e, 0.016, false, 1 - p); return [angleX(joint(z, 'upperarmR')), angleX(joint(z, 'torso')), angleX(joint(z, 'jaw'))]; };
  const wind = at(0.28), hit = at(0.5);
  check('attacking: the club is hauled back over the shoulder, jaws gaping, and has chopped down when the blow lands', wind[0] < -2.3 && wind[2] > 0.6 && hit[0] > wind[0] + 1.2, `arm ${wind[0].toFixed(2)} -> ${hit[0].toFixed(2)} rad`);
  check('...with the torso lunging forward', wind[1] < 0 && hit[1] > 0.2);
}
for (const t of ['crawler', 'hound', 'wraith', 'brute']) {
  const u = buildUndead(t, mat, 0), e = { phase: 0, timer: 0 };
  const pose = () => { const out = []; u.root.traverse((o) => { if (o.name && !o.isMesh) out.push(...o.quaternion.toArray(), ...o.position.toArray()); }); return out; };
  u.anim(e, 0.016, false, 0); const idle = pose();
  for (let i = 0; i < 30; i++) { e.phase += 0.27; u.anim(e, 0.016, true, 0); }
  const walk = pose();
  for (let i = 0; i < 30; i++) u.anim(e, 0.016, true, 0.5);
  const atk = pose(), d = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0);
  check(`${t}: idle, walk and attack are three different poses`, d(idle, walk) > 0.2 && d(walk, atk) > 0.2 && d(idle, atk) > 0.2 && walk.every(Number.isFinite), `idle-walk ${d(idle, walk).toFixed(2)}, walk-attack ${d(walk, atk).toFixed(2)}`);
}
{
  const u = buildUndead('hound', mat, 0), e = { phase: 0, timer: 0 };
  let pair = 0, opp = 0, lo = 9, hi = -9, jaw = 9;
  for (let i = 0; i < 40; i++) {
    e.phase += 0.25; u.anim(e, 0.016, true, 0);
    const fl = angleX(joint(u, 'legFL')), fr = angleX(joint(u, 'legFR')), bl = angleX(joint(u, 'legBL')), br = angleX(joint(u, 'legBR'));
    pair = Math.max(pair, Math.abs(fl - fr), Math.abs(bl - br));
    opp = Math.max(opp, Math.abs((fl - 0.15) + (bl + 0.1)));
    lo = Math.min(lo, fl); hi = Math.max(hi, fl);
    jaw = Math.min(jaw, angleX(joint(u, 'jaw')));
  }
  check('hellhound gallop: the forelegs reach together (the left leading), the hind legs together', pair > 0.1 && pair < 0.6, `largest left-right difference ${pair.toFixed(2)} rad`);
  check('...the hind legs gather under the body as the forelegs sweep back', opp < 0.15, `${opp.toFixed(2)} rad`);
  check('...with a long stride', hi - lo > 1.4, `${(hi - lo).toFixed(2)} rad`);
  check('...and the jaws open', jaw > 0.15, `${jaw.toFixed(2)} rad`);
  const a = { phase: 0, timer: 0 }, at = (p) => { for (let i = 0; i < 30; i++) u.anim(a, 0.016, false, 1 - p); return angleX(joint(u, 'jaw')); };
  check('hellhound bite: the jaws gape as it springs and are shut just after the bite lands', at(0.44) > 0.8 && at(0.56) < 0.15, `${at(0.44).toFixed(2)} -> ${at(0.56).toFixed(2)} rad`);
}
{
  const u = buildUndead('crawler', mat, 0), e = { phase: 0, timer: 0 }, v = new THREE.Vector3();
  let lo = 9, hi = -9, apart = 0;
  for (let i = 0; i < 60; i++) {
    e.phase += 0.1; u.anim(e, 0.016, true, 0); u.root.updateMatrixWorld(true);
    const l = joint(u, 'handL').getWorldPosition(v).clone(), r = joint(u, 'handR').getWorldPosition(v).clone();
    lo = Math.min(lo, l.y, r.y); hi = Math.max(hi, l.y, r.y); apart = Math.max(apart, Math.abs(l.z - r.z));
  }
  check('crawler: it hauls itself along arm over arm, each hand planted on the ground and lifted to reach again', lo > 0.02 && lo < 0.06 && hi > 0.15 && apart > 0.4, `wrist height ${lo.toFixed(2)}..${hi.toFixed(2)} m, hands up to ${apart.toFixed(2)} m apart`);
}

// ---- the creature system plays them, and picks the level of detail from the camera
{
  const scene = new THREE.Scene();
  const es = new EnemySystem(scene, mat, null);
  const T = { heightAt: () => 0, visualHeightAt: () => 0, surfaceAt: () => 1, inBounds: () => true };
  const types = Object.keys(ENEMY_TYPES);
  const list = types.map((t, i) => es.spawn(t, 10 + i * 4, 10, T));
  check('every creature type spawns with its Blender model', list.every((e) => e.group && e.group.children.length && e.variant && e.levels.length === 3), list.map((e) => `${e.type}:${e.variant}`).join(' '));
  es.lodFocus = { x: 12, z: 10 };
  const player = { x: 0, z: 0 };
  for (let i = 0; i < 400; i++) es.update(1 / 60, player, T, i / 60, 8, false);
  check('creatures rise and chase; the one beside the camera is drawn finest, a far one coarsest', list[0].lod === 0 && list.some((e) => e.lod >= 1), list.map((e) => `${e.type}:L${e.lod}`).join(' '));
  es.lodFocus = { x: 400, z: 400 };
  for (let i = 0; i < 5; i++) es.update(1 / 60, player, T, 8 + i / 60, 8, false);
  check('...and they all drop to the coarsest level when the camera is far away', list.every((e) => e.lod === 2));
  es.lodBias = 0; es.lodFocus = { x: e0(list), z: list[0].pos.z };
  for (let i = 0; i < 5; i++) es.update(1 / 60, player, T, 9 + i / 60, 8, false);
  check('...and back to fine geometry when it comes close again', list[0].lod === 0);
  es.lodBias = 2;
  for (let i = 0; i < 5; i++) es.update(1 / 60, player, T, 10 + i / 60, 8, false);
  check('a struggling frame rate (lodBias 2) forces the coarsest level even up close', list.every((e) => e.lod === 2));
  es.damage(list[0], 1000, 1, 0, 6);
  for (let i = 0; i < 90; i++) es.update(1 / 60, player, T, 11 + i / 60, 8, false);
  check('a slain creature falls and is removed', !es.list.includes(list[0]));
  es.clear();
}
function e0(l) { return l[0].pos.x; }

// ---- the zombie's golf club survives at every level of detail
{
  const { colorGeometry } = await import('../src/assets.js');
  const out = [];
  for (const l of [0, 1, 2]) {
    const slots = getAsset(`zombie:${l}`).meta.slots, pal = []; for (const i of Object.values(slots)) pal[i] = [200, 200, 200];
    const g = colorGeometry(`zombie:${l}`, 'm_forearmR', pal, 'k' + l);
    g.computeBoundingBox(); out.push(g.boundingBox.max.z);
  }
  check('the club (a 0.9 m shaft above the fist) is there at all three levels of detail', out.every((z) => z > 0.7), out.map((z) => z.toFixed(2)).join(' / ') + ' m');
}
console.log(fails ? `\n${fails} FAILED` : '\nall undead checks passed');
process.exit(fails ? 1 : 0);
