import * as THREE from 'three';
import { instantiate, getAsset, hasAsset, colorGeometry, hexRgb } from './assets.js';
import { clamp } from './util.js';

/**
 * The undead, from the Blender models (blender/enemies.py): colours per variant, level of detail, and playback of the
 * walk / attack / idle clips.
 *
 * The zombie golfer follows the pixel-art reference: bright green skin, a grey quiff over dark hair, wide googly eyes, a red open
 * mouth, a torn white shirt over a red waistband, ragged khaki trousers, big tan boots, bandaged hands and a golf club held up.
 *
 * Each creature exists at up to three levels of detail (the same sculpt on 1.9 / 3 / 5 cm voxels for a zombie). The body parts are
 * swapped by distance, so only creatures close to the camera pay for the fine geometry.
 */
const base = {
  skin: 0x78b84e, skin_rot: 0x4e8a38, shirt: 0xe6e2d6, shirt_dark: 0x8a867a, pants: 0xc8ad7a, pants_dark: 0x9a8258, belt: 0xc23a2a,
  shoe: 0xb8955f, sole: 0x5a4630, eye_white: 0xf6f6f2, pupil: 0x1a1a1e, mouth: 0xc82a2a, mouth_dark: 0x3a0c10, tooth: 0xefe8d0,
  hair: 0x9a9aa6, hair_dark: 0x34343c, bandage: 0xb48c5c, blood: 0x8a1414, bone: 0xdcd2b4, claw: 0x403020, club_shaft: 0xb8bcc4,
  club_head: 0xf0f0ee, club_grip: 0x2a2a2e, eye: 0xffe040, ember: 0xff4a10, cloak: 0x1d1626, cloak_dark: 0x120d18, fur: 0x2a2020,
  fur_dark: 0x1a1010, dark: 0x1c1410,
};

/** type -> asset name and its variants (palette overrides on top of `base`). */
export const UNDEAD = {
  shambler: {
    asset: 'zombie', cyc: (ph) => ph / (4 * Math.PI),
    variants: [
      { name: 'Reference', pal: {} },
      { name: 'Blue polo', pal: { shirt: 0x4aa8d8, pants: 0x5a6a8a, pants_dark: 0x3a4a68, hair: 0x6a5238, hair_dark: 0x241a10, belt: 0x2a2a30 } },
      { name: 'Greenskeeper', pal: { shirt: 0x6aaa5a, pants: 0xd8d0b0, belt: 0x6a4a2a, hair: 0xd8d4c4, hair_dark: 0x8a8a84, skin: 0x82c05a } },
      { name: 'Crimson', pal: { shirt: 0xb83a3a, pants: 0x3a4a5a, pants_dark: 0x28323e, hair: 0x2a2a26, hair_dark: 0x1a1a18, skin: 0x6aa84a, belt: 0xe8e2d6 } },
    ],
  },
  crawler: {
    asset: 'crawler', cyc: (ph) => (ph * 2.0) / (2 * Math.PI),        // 2.5 arm-over-arm cycles a second, 1.07 m each
    variants: [{ name: 'Crawler', pal: { shirt: 0x4aa8d8, hair: 0x6a5238, skin: 0x6aa84a } }],
  },
  hound: {
    asset: 'hound', cyc: (ph) => (ph * 1.1) / (2 * Math.PI),          // one gallop stride per clip: ~2.9 strides a second, 2.3 m each
    variants: [{ name: 'Hellhound', pal: { eye: 0xff2010, claw: 0x1a1010, skin_rot: 0x3a0f0a } }],
  },
  brute: {
    asset: 'brute', cyc: (ph) => ph / (4 * Math.PI),
    variants: [{ name: 'Brute', pal: { skin: 0x9a3a2a, skin_rot: 0x6a2418, shirt: 0x3a1a1a, pants: 0x2a1a1a, pants_dark: 0x1a1010, belt: 0x2a1010, shoe: 0x1a1a1a, sole: 0x0a0a0a, eye_white: 0xe8d8c0, pupil: 0xff3010, mouth: 0x6a1818, bandage: 0x5a3a2a, claw: 0xd8cfb0, blood: 0x601010 } }],
  },
  wraith: {
    asset: 'wraith', cyc: (ph) => (ph * 0.5) / (2 * Math.PI),
    variants: [{ name: 'Wraith', pal: { eye: 0x70ffa0, claw: 0x201830, bone: 0xb8c8c0, cloak: 0x2b2140, cloak_dark: 0x181222 } }],
  },
};

const ACTIONS = ['walk', 'attack', 'idle'];
const lodName = (type, level) => `${UNDEAD[type].asset}:${level}`;

/** Which levels of detail of this creature are loaded, finest first. */
export function undeadLevels(type) {
  return [0, 1, 2].filter((l) => hasAsset(lodName(type, l)));
}

/** The colour table for a variant, indexed by the slot numbers in undead.json. */
export function undeadPalette(type, variant, slots) {
  const spec = UNDEAD[type].variants[variant], out = [];
  for (const [name, i] of Object.entries(slots)) out[i] = hexRgb(spec.pal[name] ?? base[name] ?? 0xff00ff);
  return out;
}

/** Level to draw at distance d (metres) with hysteresis around the current level; `bias` pushes coarser when the frame rate is struggling. */
export function pickLod(levels, d, current, bias = 0) {
  const bands = (k) => (d < 10 * k ? 0 : d < 26 * k ? 1 : 2);
  let want = bands(1);
  if (current !== undefined && current !== null) {                       // only change level when clearly inside another band
    if (want > current) want = Math.max(current, bands(1.15));
    else if (want < current) want = Math.min(current, bands(0.85));
  }
  want = Math.min(2, want + bias);
  for (let k = want; k <= 2; k++) if (levels.includes(k)) return k;       // the nearest level we have, coarser first
  for (let k = want - 1; k >= 0; k--) if (levels.includes(k)) return k;
  return levels[0];
}

/**
 * One creature. `anim(e, dt, moving, attackProgress)` is called every frame by the enemy system: it picks walk, attack or idle,
 * cross-fades between them, and keeps walk in step with the creature's stride (e.phase). `setLod(level)` swaps the body parts.
 */
export function buildUndead(type, mat, variantIndex = null) {
  const def = UNDEAD[type];
  const levels = undeadLevels(type);
  if (!levels.length) throw new Error(`no model loaded for ${type}`);
  const vi = variantIndex ?? (type === 'shambler' ? (Math.random() < 0.4 ? 0 : 1 + Math.floor(Math.random() * 3)) : 0);
  const primary = levels[0];
  const slots = getAsset(lodName(type, primary)).meta.slots;
  const pal = undeadPalette(type, vi, slots);
  const key = `u:${type}:${vi}`;
  const inst = instantiate(lodName(type, primary), pal, key, mat);
  const root = new THREE.Group();
  root.add(inst.root);
  const geo = {};                                                         // level -> meshName -> geometry
  for (const l of levels) {
    geo[l] = {};
    for (const n of Object.keys(inst.meshes)) geo[l][n] = colorGeometry(lodName(type, l), n, pal, key);
  }
  let level = primary;
  const setLod = (l) => {
    if (l === level || !geo[l]) return;
    level = l;
    for (const [n, m] of Object.entries(inst.meshes)) if (geo[l][n]) m.geometry = geo[l][n];
  };
  const mixer = new THREE.AnimationMixer(inst.root);
  const act = {}, w = { walk: 0, attack: 0, idle: 1 };
  for (const n of ACTIONS) { const a = mixer.clipAction(inst.clips[n]); a.play(); a.paused = true; a.setEffectiveWeight(w[n]); act[n] = a; }
  const dur = { walk: inst.clips.walk.duration, attack: inst.clips.attack.duration, idle: inst.clips.idle.duration };
  let first = true;
  const anim = (e, dt, moving, attack) => {
    const want = attack > 0 ? 'attack' : moving ? 'walk' : 'idle';
    const k = first ? 1 : 1 - Math.exp(-dt * 12);
    first = false;
    let sum = 0;
    for (const n of ACTIONS) { w[n] += ((n === want ? 1 : 0) - w[n]) * k; sum += w[n]; }
    const t = {
      walk: (((def.cyc(e.phase) % 1) + 1) % 1) * dur.walk,
      attack: clamp(1 - attack, 0, 1) * dur.attack * 0.999,
      idle: (((e.timer * 0.5) % 1) * dur.idle),
    };
    for (const n of ACTIONS) { const a = act[n], wn = sum > 0 ? w[n] / sum : 0; a.enabled = wn > 0.002; a.setEffectiveWeight(wn); a.time = t[n]; }
    mixer.update(0);
  };
  return { root, anim, setLod, get level() { return level; }, levels, variant: def.variants[vi].name, parts: inst.meshes };
}
