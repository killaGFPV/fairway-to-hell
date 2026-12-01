import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/**
 * Characters made in Blender (see /blender): rigged voxel models exported as GLB, plus a JSON file of measurements.
 *
 * The GLB carries no colours of its own, only palette slots (see blender/voxlib.py). Here each slot is given a real colour
 * (an outfit, a skin tone, a zombie variant...) and the result is turned into the game's voxel vertex format, so Blender
 * characters are drawn by the very same shader as the terrain, trees and everything else.
 */
const loader = new GLTFLoader();
const srcOf = new WeakMap();       // instance mesh -> the source geometry it was made from
const registry = {};          // name -> { gltf, meta, bases: WeakMap(geometry -> base), cache: Map(paletteKey -> Map(geometry -> geometry)) }

export const parseGLB = (buffer) => new Promise((ok, fail) => loader.parse(buffer, '', ok, fail));

/** Turn the exporter's geometry into a "base": positions, 8-bit normals, and the slot / light / jitter / packed bytes per vertex. */
function makeBase(geo) {
  const n = geo.attributes.position.count;
  const col = geo.attributes.color;
  if (!col) throw new Error('mesh has no colour attribute (export with vertex colours)');
  const slot = new Uint8Array(n), light = new Uint8Array(n), jit = new Uint8Array(n), packed = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    slot[i] = Math.round(col.getX(i) * 255); light[i] = Math.round(col.getY(i) * 255);
    jit[i] = Math.round(col.getZ(i) * 255); packed[i] = Math.round(col.getW(i) * 255);
  }
  const nor = geo.attributes.normal, normals = new Int8Array(n * 3);
  for (let i = 0; i < n; i++) { normals[i * 3] = Math.round(nor.getX(i) * 127); normals[i * 3 + 1] = Math.round(nor.getY(i) * 127); normals[i * 3 + 2] = Math.round(nor.getZ(i) * 127); }
  return { position: geo.attributes.position, normals, index: geo.index, slot, light, jit, packed, n, radius: 0 };
}

/** A geometry in the game's voxel format with every slot filled from `palette` ([r,g,b] 0..255 per slot index). */
function colorize(base, palette) {
  const { n, slot, light, jit, packed } = base;
  const vcol = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    const c = palette[slot[i]] || [255, 0, 255];
    const f = (0.5 + jit[i] / 255) * (light[i] / 255);          // per-voxel brightness x face shade x ambient occlusion, as the game's own builder bakes it
    vcol[i * 4] = Math.min(255, c[0] * f); vcol[i * 4 + 1] = Math.min(255, c[1] * f); vcol[i * 4 + 2] = Math.min(255, c[2] * f); vcol[i * 4 + 3] = packed[i];
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', base.position);
  g.setAttribute('normal', new THREE.BufferAttribute(base.normals, 3, true));
  g.setAttribute('vcol', new THREE.BufferAttribute(vcol, 4, true));
  g.setIndex(base.index);
  g.computeBoundingSphere();
  return g;
}

export const hexRgb = (h) => [(h >> 16) & 255, (h >> 8) & 255, h & 255];

/** Register a parsed GLB (and its measurements) under a name. */
export function registerAsset(name, gltf, meta = null) {
  const bases = new WeakMap(), byName = {};
  gltf.scene.traverse((o) => { if (o.isMesh) { bases.set(o.geometry, makeBase(o.geometry)); byName[o.name] = o.geometry; } });
  registry[name] = { name, gltf, meta, bases, byName, cache: new Map() };
  return registry[name];
}
export const getAsset = (name) => {
  const a = registry[name];
  if (!a) throw new Error(`asset "${name}" is not loaded`);
  return a;
};
export const hasAsset = (name) => !!registry[name];

/** Fetch `${base}/${file}` for each [name, file, metaFile?] and register them. */
export async function loadAssets(base, list) {
  await Promise.all(list.map(async ([name, file, metaFile]) => {
    const r = await fetch(`${base}/${file}`);
    if (!r.ok) throw new Error(`could not load ${file} (${r.status})`);
    const gltf = await parseGLB(await r.arrayBuffer());
    let meta = null;
    if (metaFile) { const m = await fetch(`${base}/${metaFile}`); if (m.ok) meta = await m.json(); }
    registerAsset(name, gltf, meta);
  }));
}

/**
 * A fresh copy of the asset's node tree, coloured by `palette` (cached per `key`).
 * Returns { root, joints: {name: Object3D}, meshes: {name: Mesh}, clips: {name: AnimationClip} }.
 */
export function instantiate(name, palette, key, material) {
  const a = getAsset(name);
  const root = a.gltf.scene.clone(true);
  let perPalette = a.cache.get(key);
  if (!perPalette) a.cache.set(key, (perPalette = new Map()));
  const joints = {}, meshes = {};
  root.traverse((o) => {
    joints[o.name] = o;
    if (o.isMesh) {
      const src = o.geometry;
      let g = perPalette.get(src);
      if (!g) perPalette.set(src, (g = colorize(a.bases.get(src), palette)));
      srcOf.set(o, src);
      o.geometry = g; o.material = material; o.castShadow = true; o.receiveShadow = false;
      meshes[o.name] = o;
    }
  });
  const clips = {};
  for (const c of a.gltf.animations) clips[c.name] = c;
  return { root, joints, meshes, clips, meta: a.meta };
}

/** Recolour an instance in place (same asset, another palette). */
export function recolor(name, inst, palette, key) {
  const a = getAsset(name);
  let perPalette = a.cache.get(key);
  if (!perPalette) a.cache.set(key, (perPalette = new Map()));
  for (const m of Object.values(inst.meshes)) {
    const src = srcOf.get(m);
    let g = perPalette.get(src);
    if (!g) perPalette.set(src, (g = colorize(a.bases.get(src), palette)));
    m.geometry = g;
  }
}

/** The coloured geometry of one body part of an asset (used to swap a creature between its levels of detail). */
export function colorGeometry(name, meshName, palette, key) {
  const a = getAsset(name);
  const src = a.byName[meshName];
  if (!src) return null;
  let perPalette = a.cache.get(key);
  if (!perPalette) a.cache.set(key, (perPalette = new Map()));
  let g = perPalette.get(src);
  if (!g) perPalette.set(src, (g = colorize(a.bases.get(src), palette)));
  return g;
}
