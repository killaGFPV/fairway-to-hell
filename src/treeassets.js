import * as THREE from 'three';
import { loadAssets, hasAsset, getAsset, colorGeometry, hexRgb } from './assets.js';

/**
 * The Blender-made trees (blender/trees.py -> public/models/trees.{hi,mid,far}.glb + trees.json): three levels of detail of the same trees,
 * each GLB holding one mesh per variant named `<species>_v<k>`. The GLB carries palette slots and texture ids only; the palette comes from the
 * JSON, and the wind data the shader needs for the rustling leaves (`vsl`) is worked out here from the geometry itself.
 */
export const TREE_LEVELS = ['hi', 'mid', 'far'];
const LEAF = 7;                                          // TEX.LEAF (voxel.js): the packed alpha byte holds tex in bits 2-4

/** Fetch the tree files. `levels`: which to load (a phone loads mid and far only). Resolves to false (and logs) when they are missing: the game then grows its classic tree only. */
export async function loadTreeAssets(base, levels = TREE_LEVELS) {
  try {
    await loadAssets(base, levels.map((l) => [`trees:${l}`, `trees.${l}.glb`, 'trees.json']));
    return true;
  } catch (e) {
    console.warn('Blender trees not available, using the classic tree only:', e.message);
    return false;
  }
}

export const treesLoaded = () => hasAsset('trees:mid') || hasAsset('trees:hi') || hasAsset('trees:far');

/** The trees.json metadata ({ levels, slots, species: { gum: { variants, trunk: {r, h}, crowns: [{x, y, z, r, ry} per variant], palettes, ... } } }) or null when no tree level is loaded. */
export function treeMeta() {
  for (const l of ['mid', 'hi', 'far']) if (hasAsset(`trees:${l}`)) return getAsset(`trees:${l}`).meta;
  return null;
}

/**
 * The vsl wind attribute for a geometry in the game's voxel format whose voxels sit on a lattice of `res` metres (grid lines at origin + n * res):
 * per vertex (seed, size, axis, 255) for leaf voxels, zeros elsewhere. As voxel.js does when it builds a model with `slide`: the axis is the one the
 * voxel's outward face lies on (exposed on one side and supported on the other), and the voxel then slides along the other two.
 */
export function slideData(geo, res, origin = [0, 0, 0]) {
  const pos = geo.attributes.position, nor = geo.attributes.normal, vc = geo.attributes.vcol.array, idx = geo.index.array;
  const n = pos.count, out = new Uint8Array(n * 4);
  const tris = idx.length / 3;
  const faceKey = new Float64Array(tris).fill(-1), vox = new Map();
  for (let t = 0; t < tris; t++) {
    const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
    if (((vc[a * 4 + 3] >> 2) & 7) !== LEAF) continue;
    const nx = nor.getX(a), ny = nor.getY(a), nz = nor.getZ(a);
    const ax = Math.abs(nx) >= Math.abs(ny) && Math.abs(nx) >= Math.abs(nz) ? 0 : Math.abs(ny) >= Math.abs(nz) ? 1 : 2;
    const sign = (ax === 0 ? nx : ax === 1 ? ny : nz) > 0 ? 1 : 0;
    const I = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      const get = k === 0 ? 'getX' : k === 1 ? 'getY' : 'getZ', o = origin[k] || 0;
      if (k === ax) I[k] = Math.round((pos[get](a) - o) / res) - sign;                         // the face lies on a grid plane: the voxel is behind it
      else I[k] = Math.floor(((pos[get](a) + pos[get](b) + pos[get](c)) / 3 - o) / res);           // the triangle's middle is inside the face
    }
    const key = (I[0] + 2048) + 4096 * ((I[1] + 2048) + 4096 * (I[2] + 2048));
    faceKey[t] = key;
    let v = vox.get(key);
    if (!v) vox.set(key, (v = { mask: 0, ix: I[0], iy: I[1], iz: I[2], axis: -1 }));
    v.mask |= 1 << (ax * 2 + (sign ? 0 : 1));
  }
  const sizeB = Math.min(255, Math.round((res / 0.5) * 255));
  for (const v of vox.values()) {
    for (let a = 0; a < 3 && v.axis < 0; a++) if (!!(v.mask & (1 << (a * 2))) !== !!(v.mask & (1 << (a * 2 + 1)))) v.axis = a;      // exposed one side only: a surface voxel
    for (let a = 0; a < 3 && v.axis < 0; a++) if (v.mask & (3 << (a * 2))) v.axis = a;
    v.seed = (Math.imul(v.ix, 73856093) ^ Math.imul(v.iy, 19349663) ^ Math.imul(v.iz, 83492791)) >>> 0 & 255;
  }
  for (let t = 0; t < tris; t++) {
    if (faceKey[t] < 0) continue;
    const v = vox.get(faceKey[t]);
    for (let k = 0; k < 3; k++) { const i = idx[t * 3 + k] * 4; out[i] = v.seed; out[i + 1] = sizeB; out[i + 2] = Math.max(0, v.axis); out[i + 3] = 255; }
  }
  return out;
}

const slid = new WeakSet();
/**
 * The geometry of one tree: species ("gum"), variant (0, 1...), level ("hi" | "mid" | "far"), colours from the palette named `paletteName`.
 * Returns null when that tree is not loaded. Geometries are cached per palette, so the same call returns the same object.
 */
export function treeGeometry(species, variant, level, paletteName = 'lush') {
  const name = `trees:${level}`;
  if (!hasAsset(name)) return null;
  const meta = getAsset(name).meta, sp = meta?.species?.[species];
  if (!sp) return null;
  const pal = sp.palettes?.[paletteName] || sp.palettes?.lush;
  const slots = meta.slots?.[species] || [];
  const palette = slots.map((s) => hexRgb(parseInt(String(pal?.[s] ?? '#ff00ff').slice(1), 16)));
  const g = colorGeometry(name, `${species}_v${variant % (sp.variants || 1)}`, palette, `${species}|${paletteName}`);
  if (g && !slid.has(g)) {
    const lv = meta.levels[level];
    g.setAttribute('vsl', new THREE.BufferAttribute(slideData(g, lv.res, lv.origin), 4, true));
    slid.add(g);
  }
  return g;
}
