import * as THREE from 'three';
import { hexToRgb, hash2 } from './util.js';

// Shared uniforms for the voxel material (flicker of emissive voxels, flowing lava, etc.).
export const voxelUniforms = { uTime: { value: 0 } };
/** Current wind (world x,z in m/s): drives foliage sway in materials created with { sway: true }. */
export const windUniforms = { uWind: { value: new THREE.Vector2() } };

/** Texture ids (3 bits) packed into the vertex alpha byte. */
export const TEX = { NONE: 0, GRASS: 1, ROCK: 2, SAND: 3, WOOD: 4, LAVA: 5, STONE: 6, LEAF: 7 };

/** Pack per-vertex data into one byte: bits0-1 quad corner, bits2-4 texture id, bits5-7 glow (0..7). */
export const packA = (corner, tex, glow) => (corner & 3) | ((tex & 7) << 2) | (Math.round(Math.min(1, Math.max(0, glow)) * 7) << 5);

// How many sub-voxels each authored voxel is split into per axis (2 => 8x the voxels).
let VOX_SUB = 2;
export const setVoxelDetail = (n) => { VOX_SUB = n; };
export const getVoxelDetail = () => VOX_SUB;
/** Sub-voxel split for a model class: `mult` 1 = the quality preset, 2 = twice as fine per axis, etc. */
export const detail = (mult = 1) => Math.max(1, Math.round(VOX_SUB * mult));

/**
 * Lambert material tuned for voxel data:
 *  - `vcol` attribute: sRGB bytes (r,g,b) + packed byte (corner/texture/glow). Decoded in-shader (4 bytes/vertex).
 *  - procedural textures per texture id: grass blades, cracked rock, sand ripples, bark grain, flowing lava, brick, leaves.
 *  - per-voxel edge bevel shading that fades out with distance (no moire).
 */
export function makeVoxelMaterial(opts = {}) {
  const { bevel = 1, sway = false, ...rest } = opts;
  const m = new THREE.MeshLambertMaterial(rest);
  if (sway) m.defines = { SWAY: 1 };
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = voxelUniforms.uTime;
    shader.uniforms.uWind = windUniforms.uWind;
    shader.uniforms.uBevel = { value: bevel };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
uniform float uTime;
uniform vec2 uWind;
#ifdef SWAY
attribute vec4 vsl;      // leaf voxels: x = per-voxel random seed, y = voxel size (x0.5 m), z = the axis its outward face lies on
#endif
attribute vec4 vcol;
varying vec4 vCol;
varying vec3 vGP;
varying vec3 vLP;
varying vec3 vON;
varying vec2 vUV;
flat varying float vTex;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
float ai = floor(vcol.a * 255.0 + 0.5);
vUV = vec2(mod(ai, 2.0), mod(floor(ai / 2.0), 2.0));
float texId = mod(floor(ai / 4.0), 8.0);
vTex = texId;
vCol = vec4(pow(vcol.rgb, vec3(2.2)), floor(ai / 32.0) / 7.0);
#ifdef SWAY
{
  // Trees in the wind: the trunk and canopy lean only a little; the LEAVES rustle. (A big slow coherent sway of the whole
  // tree reads as seaweed under water, which is what this replaced.) Gust fronts roll through the canopy downwind.
  float isBark = (texId > 3.5 && texId < 4.5) ? 1.0 : 0.0;
  float isLeaf = texId > 6.5 ? 1.0 : 0.0;
  float hh = max(position.y, 0.0);
  #ifdef USE_INSTANCING
    mat3 im3 = mat3(instanceMatrix);
    float s2 = dot(im3[0], im3[0]);
    vec2 ph = instanceMatrix[3].xz;
  #else
    mat3 im3 = mat3(1.0);
    float s2 = 1.0;
    vec2 ph = vec2(0.0);
  #endif
  float wsp = length(uWind);
  vec2 wd = wsp > 0.01 ? uWind / wsp : vec2(1.0, 0.0);
  float k = clamp(wsp / 9.0, 0.0, 1.3);
  // gust fronts: bands of stronger wind travelling downwind
  float gfront = 0.5 + 0.5 * sin(dot(ph, wd) * 0.05 - uTime * 2.3 + position.y * 0.04);
  float gust = 0.45 + 0.55 * gfront * gfront;
  // trunk and canopy lean: slight, and quick to follow a gust
  float lean = hh * hh * 0.00016 * k * gust * (isBark + isLeaf);
  // Leaf rustle: every leaf voxel slides as one rigid piece along its outward face (never in or out of it), each with its own
  // rhythm, so the canopy surface shimmers and the voxels shuffle past their neighbours. Gusts push the slide downwind.
  float seed = vsl.x * 255.0;
  float vsz = vsl.y * 0.5;
  float ax = floor(vsl.z * 255.0 + 0.5);
  float r1 = fract(seed * 0.6180339), r2 = fract(seed * 0.3819660 + 0.37);
  float a1 = sin(uTime * (9.0 + r1 * 7.0) + seed * 2.399);
  float a2 = sin(uTime * (11.0 + r2 * 8.0) + seed * 1.618 + 1.3);
  vec3 tu = ax < 0.5 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 tv = ax > 1.5 ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0);
  vec3 wl = transpose(im3) * vec3(wd.x, 0.0, wd.y);
  wl = wl / max(length(wl), 1e-4);
  float amp = vsz * 0.34 * k * (0.3 + 0.7 * gust) * isLeaf;
  vec3 slide = (tu * (a1 + 0.5 * gust * dot(wl, tu)) + tv * (a2 + 0.5 * gust * dot(wl, tv))) * amp;
  vec3 dW = vec3(wd.x, 0.0, wd.y) * lean;
  transformed += (transpose(im3) * dW) / s2 + slide;
}
#endif
vGP = (modelMatrix * vec4(transformed, 1.0)).xyz;
vLP = position;
vON = normal;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uTime;
uniform float uBevel;
varying vec4 vCol;
varying vec3 vGP;
varying vec3 vLP;
varying vec3 vON;
varying vec2 vUV;
flat varying float vTex;
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), f.x), mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm2(vec2 p){ return vnoise(p) * 0.5 + vnoise(p * 2.1) * 0.3 + vnoise(p * 4.3) * 0.2; }`)
      .replace('#include <color_fragment>', `
vec3 an = abs(vON);
bool sideFace = an.y < 0.5;
vec2 tuv = an.y > 0.5 ? vLP.xz : (an.x > 0.5 ? vLP.zy : vLP.xy);
float texM = 1.0;
float lavaHot = 0.0;
float tx = vTex;
// Metres covered by one pixel. Procedural texture detail is far smaller than that in the distance (and when the
// iso camera is zoomed out), so skip the ~10 noise evaluations there: most pixels on screen are 'far'.
float pixM = length(fwidth(vLP));
if (pixM > 0.06) {
  texM = 0.95;
  lavaHot = (tx > 4.5 && tx < 5.5) ? 0.35 : 0.0;
} else if (tx < 0.5) {
  texM = 0.93 + 0.14 * vnoise(tuv * 30.0);
} else if (tx < 1.5) {
  if (sideFace) {
    texM = 0.62 + 0.6 * vnoise(vec2(tuv.x * 16.0, tuv.y * 46.0)) + 0.15 * vnoise(tuv * 9.0);
  } else {
    float bl = vnoise(vec2(tuv.x * 90.0, tuv.y * 22.0));
    float bl2 = vnoise(vec2(tuv.x * 24.0, tuv.y * 70.0));
    float pat = vnoise(tuv * 5.0);
    texM = 0.72 + 0.26 * bl + 0.2 * bl2 + 0.16 * pat;
    texM *= 0.94 + 0.12 * step(0.86, hash12(floor(tuv * 55.0)));
  }
} else if (tx < 2.5) {
  float n1 = fbm2(tuv * 11.0);
  float cr = abs(vnoise(tuv * 6.0 + 3.0) - 0.5);
  texM = (0.74 + 0.7 * n1) * mix(0.62, 1.0, smoothstep(0.0, 0.045, cr));
  texM *= 0.92 + 0.16 * hash12(floor(tuv * 60.0));
} else if (tx < 3.5) {
  float r = sin((tuv.x * 0.8 + tuv.y * 0.55) * 42.0 + vnoise(tuv * 5.0) * 7.0);
  texM = 0.93 + 0.07 * r + 0.14 * (hash12(floor(tuv * 140.0)) - 0.5);
} else if (tx < 4.5) {
  vec2 wuv = sideFace ? vec2(vLP.x + vLP.z, vLP.y) : tuv;
  float g = vnoise(vec2(wuv.x * 26.0, wuv.y * 2.4));
  float furrow = smoothstep(0.3, 0.55, vnoise(vec2(wuv.x * 11.0, wuv.y * 1.2)));
  texM = (0.82 + 0.4 * g) * mix(0.74, 1.0, furrow);
} else if (tx < 5.5) {
  vec2 q = tuv * 2.6 + vec2(uTime * 0.12, uTime * 0.07);
  float flow = fbm2(q + fbm2(q * 1.7 + uTime * 0.05) * 1.3);
  float crust = smoothstep(0.52, 0.66, vnoise(tuv * 4.5 + uTime * 0.03));
  texM = (0.55 + 1.1 * flow) * mix(1.0, 0.22, crust);
  lavaHot = (1.0 - crust) * pow(flow, 2.5) * 1.8;
} else if (tx < 6.5) {
  vec2 b = tuv / vec2(0.5, 0.28);
  float row = floor(b.y);
  b.x += 0.5 * mod(row, 2.0);
  vec2 f = fract(b);
  float edge = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y));
  float mort = smoothstep(0.0, 0.07, edge);
  texM = mix(0.5, 1.0, mort) * (0.82 + 0.3 * hash12(floor(b))) * (0.9 + 0.2 * vnoise(tuv * 40.0));
} else {
  float n = vnoise(tuv * 24.0) * 0.6 + vnoise(tuv * 62.0) * 0.4;
  texM = 0.84 + 0.5 * n + 0.3 * step(0.93, hash12(floor(tuv * 42.0)));
}
{
  vec2 ev = min(vUV, 1.0 - vUV);
  float ed = min(ev.x, ev.y);
  float fw = fwidth(vUV.x) + fwidth(vUV.y);
  float strength = (1.0 - smoothstep(0.12, 0.4, fw)) * uBevel;
  texM *= mix(1.0, 0.74 + 0.26 * smoothstep(0.0, 0.11, ed), strength);
}
diffuseColor.rgb *= vCol.rgb * texM;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{
  float fl = 0.8 + 0.2 * sin(uTime * 2.3 + vGP.x * 0.9 + vGP.z * 0.7) * sin(uTime * 1.3 + vGP.z * 0.5 + vGP.y);
  totalEmissiveRadiance += vCol.rgb * vCol.a * 1.7 * fl;
  totalEmissiveRadiance += vec3(1.0, 0.42, 0.08) * lavaHot * vCol.a;
}`);
  };
  return m;
}

const FACES = [
  { n: [1, 0, 0], u: [0, 1, 0], v: [0, 0, 1], shade: 0.82 },
  { n: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0], shade: 0.72 },
  { n: [0, 1, 0], u: [0, 0, 1], v: [1, 0, 0], shade: 1.0 },
  { n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1], shade: 0.5 },
  { n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0], shade: 0.9 },
  { n: [0, 0, -1], u: [0, 1, 0], v: [1, 0, 0], shade: 0.68 },
];
const CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
const NEIGH = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

const key = (x, y, z) => (x + 1024) | ((y + 1024) << 11) | ((z + 1024) << 22);

export class VoxelModel {
  constructor() { this.map = new Map(); this.defTex = TEX.NONE; }

  set(x, y, z, color, glow = 0, tex = this.defTex) {
    const [r, g, b] = typeof color === 'number' ? hexToRgb(color) : color;
    this.map.set(key(x, y, z), { x, y, z, r, g, b, glow, tex });
    return this;
  }
  has(x, y, z) { return this.map.has(key(x, y, z)); }
  remove(x, y, z) { this.map.delete(key(x, y, z)); }

  /** Inclusive box fill. `color` may be a hex number or (x,y,z) => hex. */
  box(x0, y0, z0, x1, y1, z1, color, glow = 0, tex = this.defTex) {
    for (let x = x0; x <= x1; x++)
      for (let y = y0; y <= y1; y++)
        for (let z = z0; z <= z1; z++)
          this.set(x, y, z, typeof color === 'function' ? color(x, y, z) : color, glow, tex);
    return this;
  }

  ellipsoid(cx, cy, cz, rx, ry, rz, color, glow = 0, rng = null, noise = 0, tex = this.defTex) {
    for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++)
      for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++)
        for (let z = Math.floor(cz - rz); z <= Math.ceil(cz + rz); z++) {
          const d = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 + ((z - cz) / rz) ** 2;
          if (d > 1 + (rng ? (rng() - 0.5) * noise : 0)) continue;
          this.set(x, y, z, typeof color === 'function' ? color(x, y, z) : color, glow, tex);
        }
    return this;
  }

  bounds() {
    let mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
    for (const v of this.map.values()) {
      mn = [Math.min(mn[0], v.x), Math.min(mn[1], v.y), Math.min(mn[2], v.z)];
      mx = [Math.max(mx[0], v.x), Math.max(mx[1], v.y), Math.max(mx[2], v.z)];
    }
    return { mn, mx };
  }

  /** Split every voxel into sub^3 voxels with a little per-voxel colour grain. */
  _subdivided(sub, grain) {
    const out = new VoxelModel();
    for (const v of this.map.values()) {
      for (let dx = 0; dx < sub; dx++) for (let dy = 0; dy < sub; dy++) for (let dz = 0; dz < sub; dz++) {
        const X = v.x * sub + dx, Y = v.y * sub + dy, Z = v.z * sub + dz;
        const f = 1 + (hash2(X * 31 + Z, Y * 17 + Z * 3) - 0.5) * 2 * grain;
        out.map.set(key(X, Y, Z), { x: X, y: Y, z: Z, r: Math.min(255, v.r * f), g: Math.min(255, v.g * f), b: Math.min(255, v.b * f), glow: v.glow, tex: v.tex });
      }
    }
    return out;
  }

  /** Chamfer convex corners: drop voxels that are exposed on all three axes and weakly supported. */
  _bevelled() {
    const drop = [];
    for (const v of this.map.values()) {
      if (v.glow > 0) continue;
      let present = 0, ax = 0;
      for (let a = 0; a < 3; a++) {
        const p = this.has(v.x + NEIGH[a * 2][0], v.y + NEIGH[a * 2][1], v.z + NEIGH[a * 2][2]);
        const m = this.has(v.x + NEIGH[a * 2 + 1][0], v.y + NEIGH[a * 2 + 1][1], v.z + NEIGH[a * 2 + 1][2]);
        present += (p ? 1 : 0) + (m ? 1 : 0);
        if (!(p && m)) ax++;
      }
      // exactly three neighbours (one per axis) = outer corner of a block
      if (present === 3 && ax === 3) drop.push(v);
    }
    for (const v of drop) this.map.delete(key(v.x, v.y, v.z));
    return this;
  }

  /**
   * Build an exposed-face mesh with baked per-vertex ambient occlusion.
   * origin: [ox,oy,oz] in *authored* voxel units subtracted from every voxel (default: centred on XZ, base at Y=0).
   * size: size of an authored voxel in metres. Detail splitting keeps the physical size identical.
   */
  build(size = 1, origin = null, { sub = VOX_SUB, bevel = true, grain = 0.05, slide = false } = {}) {
    const { mn, mx } = this.bounds();
    const o0 = origin || [(mn[0] + mx[0] + 1) / 2, mn[1], (mn[2] + mx[2] + 1) / 2];
    let model = this, o = o0, s = size;
    if (sub > 1) { model = this._subdivided(sub, grain); o = o0.map((c) => c * sub); s = size / sub; }
    if (bevel && sub > 1) model._bevelled();
    const pos = [], nor = [], col = [], idx = [], sl = [];
    let vc = 0;
    const has = (x, y, z) => model.map.has(key(x, y, z));
    for (const vx of model.map.values()) {
      // leaf voxels get a random seed, their size, and the axis their outward face is on (they slide only along the other two)
      let slB = [0, 0, 0, 0];
      if (slide && vx.tex === TEX.LEAF) {
        let axis = -1;
        for (let a = 0; a < 3 && axis < 0; a++) {
          const p = has(vx.x + NEIGH[a * 2][0], vx.y + NEIGH[a * 2][1], vx.z + NEIGH[a * 2][2]), m = has(vx.x + NEIGH[a * 2 + 1][0], vx.y + NEIGH[a * 2 + 1][1], vx.z + NEIGH[a * 2 + 1][2]);
          if (p !== m) axis = a;                                  // exposed on one side, supported on the other: a surface voxel
        }
        if (axis < 0) for (let a = 0; a < 3 && axis < 0; a++) if (!has(vx.x + NEIGH[a * 2][0], vx.y + NEIGH[a * 2][1], vx.z + NEIGH[a * 2][2])) axis = a;
        slB = [Math.floor(hash2(vx.x * 7 + vx.z, vx.y * 13 + 3) * 256) & 255, Math.min(255, Math.round((s / 0.5) * 255)), Math.max(0, axis), 255];
      }
      for (const f of FACES) {
        const [nx, ny, nz] = f.n;
        if (has(vx.x + nx, vx.y + ny, vx.z + nz)) continue;
        const [ux, uy, uz] = f.u, [vx_, vy_, vz_] = f.v;
        const aos = [];
        let k = 0;
        for (const [cu, cv] of CORNERS) {
          const bx = vx.x + nx, by = vx.y + ny, bz = vx.z + nz;
          const s1 = has(bx + cu * ux, by + cu * uy, bz + cu * uz) ? 1 : 0;
          const s2 = has(bx + cv * vx_, by + cv * vy_, bz + cv * vz_) ? 1 : 0;
          const c = has(bx + cu * ux + cv * vx_, by + cu * uy + cv * vy_, bz + cu * uz + cv * vz_) ? 1 : 0;
          const ao = s1 && s2 ? 0 : 3 - (s1 + s2 + c);
          aos.push(ao);
          const px = vx.x + 0.5 + 0.5 * nx + 0.5 * (cu * ux + cv * vx_) - o[0];
          const py = vx.y + 0.5 + 0.5 * ny + 0.5 * (cu * uy + cv * vy_) - o[1];
          const pz = vx.z + 0.5 + 0.5 * nz + 0.5 * (cu * uz + cv * vz_) - o[2];
          pos.push(px * s, py * s, pz * s);
          nor.push(nx, ny, nz);
          if (slide) sl.push(slB[0], slB[1], slB[2], slB[3]);
          const br = f.shade * (0.6 + 0.4 * (ao / 3));
          col.push(Math.min(255, vx.r * br), Math.min(255, vx.g * br), Math.min(255, vx.b * br), packA(k, vx.tex, vx.glow));
          k++;
        }
        if (aos[0] + aos[2] > aos[1] + aos[3]) idx.push(vc + 1, vc + 2, vc + 3, vc + 1, vc + 3, vc);
        else idx.push(vc, vc + 1, vc + 2, vc, vc + 2, vc + 3);
        vc += 4;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Int8BufferAttribute(nor, 3, true));
    g.setAttribute('vcol', new THREE.BufferAttribute(new Uint8Array(col), 4, true));
    if (slide) g.setAttribute('vsl', new THREE.BufferAttribute(new Uint8Array(sl), 4, true));
    g.setIndex(vc > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
    g.computeBoundingSphere();
    return g;
  }
}

/** Slight brightness jitter on a hex colour. */
export function jitter(hex, amt, rng) {
  const f = 1 + (rng() - 0.5) * 2 * amt;
  const [r, g, b] = hexToRgb(hex);
  return [Math.min(255, r * f), Math.min(255, g * f), Math.min(255, b * f)];
}


