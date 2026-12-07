import * as THREE from 'three';
import { reliefUniforms } from './voxel.js';

const SKY_VERT = /* glsl */`
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_Position.z = gl_Position.w; // always at far plane
}`;

const SKY_FRAG = /* glsl */`
precision highp float;
varying vec3 vDir;
uniform float uTime;
uniform float uFlash;
uniform float uDay;
uniform float uCover;
uniform vec3 uMoon;
uniform vec3 uHorizon;
uniform vec3 uMid;
uniform vec3 uZenith;
uniform vec3 uCloudLit;
uniform vec3 uCloudShade;
uniform vec3 uSunDir;
uniform vec3 uSunCol;
uniform vec3 uRidge;
uniform vec3 uFog;

float h21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float vn(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f*f*(3.0-2.0*f);
  return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y);
}
float fbm(vec2 p){ float s=0.0, a=0.5; for(int i=0;i<5;i++){ s+=a*vn(p); p*=2.03; a*=0.5; } return s; }

void main() {
  vec3 d = normalize(vDir);
  float e = d.y;
  float az = atan(d.z, d.x);
  float k = clamp(e, 0.0, 1.0);
  vec3 col;

  if (uDay > 0.5) {
    // ---- daylight: blue gradient, sun, procedural clouds with adjustable cover, hazy mountains --------
    col = mix(uHorizon, uMid, smoothstep(0.0, 0.30, k));
    col = mix(col, uZenith, smoothstep(0.12, 0.9, k));

    vec3 sdir = normalize(uSunDir);
    float sd = max(dot(d, sdir), 0.0);
    vec3 sunAdd = uSunCol * (pow(sd, 5.0) * 0.16 + pow(sd, 40.0) * 0.5 + smoothstep(0.9990, 0.9996, sd) * 7.0);

    // cloud deck projected onto a plane: perspective makes clouds smaller and denser toward the horizon
    vec2 cuv = d.xz / (max(e, 0.0) + 0.34);
    vec2 p = cuv * 0.85 + vec2(uTime * 0.0045, uTime * 0.0028);
    float base = fbm(p);
    float det = fbm(p * 3.2 + 9.1);
    float dens = base * 0.68 + det * 0.32;
    float thr = 0.5 + (0.5 - uCover) * 0.46;                   // more cover => lower threshold
    float cov = smoothstep(thr - 0.05, thr + 0.13, dens);
    // cheap lighting: if the cloud is thicker toward the sun it shades us, otherwise we are sunlit
    vec2 sd2 = normalize(sdir.xz + vec2(1e-4));
    float dS = fbm(p + sd2 * 0.22) * 0.68 + det * 0.32;
    float shade = clamp((dS - dens) * 3.2, 0.0, 1.0);
    float thick = smoothstep(thr, thr + 0.34, dens);
    vec3 cloudCol = mix(uCloudLit, uCloudShade, clamp(shade * 0.75 + thick * 0.4, 0.0, 1.0));
    cloudCol += uSunCol * pow(sd, 9.0) * 0.30 * (1.0 - thick);   // bright rims on thin edges near the sun
    float hz = smoothstep(0.0, 0.14, e);
    float haze = 1.0 - smoothstep(0.0, 0.38, e);
    cloudCol = mix(cloudCol, uHorizon, haze * 0.55);              // distant clouds melt into the haze
    float cm = cov * hz;

    col += sunAdd * (1.0 - cm * 0.92);                            // clouds can hide the sun
    col = mix(col, cloudCol, cm);

    // distant, hazy mountain range
    float ridge = 0.030 + 0.045 * fbm(vec2(az * 3.2, 4.0)) + 0.02 * sin(az * 11.0) * fbm(vec2(az * 9.0, 1.0));
    float inRidge = smoothstep(ridge + 0.006, ridge - 0.006, e);
    col = mix(col, mix(uRidge, uHorizon, 0.35), inRidge * 0.9);
    col = mix(col, uFog, smoothstep(0.0, -0.25, e));

    col += uFlash * vec3(0.55, 0.6, 0.95) * 0.35;
  } else {
    // ---- hellfire: ember horizon -> bruised purple -> black zenith, blood moon, churning clouds -------
    vec3 horizon = vec3(0.95, 0.24, 0.07);
    vec3 mid = vec3(0.26, 0.04, 0.12);
    vec3 zen = vec3(0.025, 0.01, 0.055);
    col = mix(horizon, mid, smoothstep(0.0, 0.22, k));
    col = mix(col, zen, smoothstep(0.15, 0.85, k));

    vec2 cuv = d.xz / (e + 0.35) * 1.4;
    float c = fbm(cuv * 1.3 + vec2(uTime * 0.012, uTime * 0.006));
    float c2 = fbm(cuv * 3.1 - vec2(uTime * 0.02, 0.0));
    float cl = smoothstep(0.42, 0.78, c * 0.75 + c2 * 0.35) * smoothstep(-0.02, 0.18, e);
    vec3 cloudLit = mix(vec3(0.08, 0.02, 0.05), vec3(0.95, 0.28, 0.08), pow(1.0 - clamp(e * 2.2, 0.0, 1.0), 2.0) * (0.4 + 0.6 * c2));
    col = mix(col, cloudLit, cl * 0.85);

    vec2 sp = vec2(az * 40.0, e * 80.0);
    float st = step(0.9965, h21(floor(sp))) * smoothstep(0.25, 0.6, e) * (1.0 - cl);
    col += st * vec3(0.8, 0.5, 0.5) * 0.7;

    float md = distance(d, normalize(uMoon));
    float disc = smoothstep(0.115, 0.108, md);
    float crater = fbm((d.xy - uMoon.xy) * 30.0);
    vec3 moon = mix(vec3(0.55, 0.05, 0.04), vec3(1.0, 0.32, 0.14), crater);
    col += pow(max(0.0, 1.0 - md * 3.2), 3.0) * vec3(0.9, 0.18, 0.1) * 0.55;
    col = mix(col, moon * 1.25, disc * (1.0 - cl * 0.55));

    float ridge = 0.035 + 0.07 * fbm(vec2(az * 3.2, 4.0)) + 0.03 * sin(az * 11.0) * fbm(vec2(az * 9.0, 1.0));
    float inRidge = smoothstep(ridge + 0.006, ridge - 0.006, e);
    vec3 ridgeCol = vec3(0.02, 0.005, 0.01) + vec3(0.5, 0.1, 0.03) * pow(max(0.0, 1.0 - e / (ridge + 0.001)), 5.0) * 0.5;
    col = mix(col, ridgeCol, inRidge);
    col = mix(col, vec3(0.03, 0.01, 0.015), smoothstep(0.0, -0.3, e));

    col += uFlash * vec3(0.55, 0.6, 0.95) * (0.4 + 0.6 * cl);
  }
  gl_FragColor = vec4(col, 1.0);
}`;

/**
 * Sky moods. Colours are sRGB hex numbers (converted to linear) or [r,g,b] arrays that are already linear.
 * cover: 0 = cloudless .. 1 = solid overcast.
 */
export const SKY_PRESETS = {
  clear: {
    label: 'Clear', day: true, cover: 0.22,
    horizon: 0xcfe4f7, mid: 0x7db4ec, zenith: 0x2f6fc6, cloudLit: 0xffffff, cloudShade: 0xa9b8d0, ridge: 0x8fa9c6,
    sunColor: 0xfff2d8, sunIntensity: 3.1, sunDir: [-0.45, 0.78, 0.42],
    hemiSky: 0xa8ceff, hemiGround: 0x7c8a5e, hemi: 1.35,
    fogColor: 0xcfe0f0, fog: 0.0014, fogIso: 0.0008, background: 0x9cc4ee,
    embers: false, bloomThreshold: 1.1, exposure: 1.15,
  },
  cloudy: {
    label: 'Cloudy', day: true, cover: 0.58,
    horizon: 0xc5d6e8, mid: 0x78a6dc, zenith: 0x3a6cb0, cloudLit: 0xf4f6fa, cloudShade: 0x93a1b8, ridge: 0x8499b3,
    sunColor: 0xfff0d6, sunIntensity: 2.7, sunDir: [-0.45, 0.78, 0.42],
    hemiSky: 0xa6c4ee, hemiGround: 0x78865c, hemi: 1.5,
    fogColor: 0xc3d3e4, fog: 0.0017, fogIso: 0.0009, background: 0x93b4dc,
    embers: false, bloomThreshold: 1.1, exposure: 1.15,
  },
  overcast: {
    label: 'Overcast', day: true, cover: 0.95,
    horizon: 0xb9c3ce, mid: 0x9fabb9, zenith: 0x7d8b9c, cloudLit: 0xdfe3e8, cloudShade: 0x8a95a3, ridge: 0x8e98a6,
    sunColor: 0xf2eee6, sunIntensity: 1.6, sunDir: [-0.4, 0.82, 0.4],
    hemiSky: 0xb4c0cf, hemiGround: 0x70785e, hemi: 2.0,
    fogColor: 0xaeb8c4, fog: 0.0021, fogIso: 0.0011, background: 0x9aa6b4,
    embers: false, bloomThreshold: 1.1, exposure: 1.2,
  },
  hell: {
    label: 'Hellfire', day: false, cover: 0.7,
    horizon: [0.95, 0.24, 0.07], mid: [0.26, 0.04, 0.12], zenith: [0.025, 0.01, 0.055], cloudLit: [0.9, 0.3, 0.1], cloudShade: [0.08, 0.02, 0.05], ridge: [0.02, 0.005, 0.01],
    sunColor: 0xff8a50, sunIntensity: 3.1, sunDir: [-0.55, 0.52, 0.45],
    hemiSky: 0x7a3a5a, hemiGround: 0x1c2a14, hemi: 1.15,
    fogColor: 0x3a1218, fog: 0.0046, fogIso: 0.0023, background: 0x1a0608,
    embers: true, bloomThreshold: 0.82, exposure: 1.05,
  },
};

const toColor = (v) => (Array.isArray(v) ? new THREE.Color().setRGB(v[0], v[1], v[2], THREE.LinearSRGBColorSpace) : new THREE.Color(v));

export class Sky {
  constructor(scene) {
    this.scene = scene;
    this.flash = 0;
    const geo = new THREE.SphereGeometry(1, 48, 24);
    const C = () => ({ value: new THREE.Color() });
    this.mat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
      uniforms: {
        uTime: { value: 0 }, uFlash: { value: 0 }, uDay: { value: 1 }, uCover: { value: 0.5 },
        uMoon: { value: new THREE.Vector3(-0.45, 0.32, 0.8) },
        uHorizon: C(), uMid: C(), uZenith: C(), uCloudLit: C(), uCloudShade: C(), uRidge: C(), uFog: C(),
        uSunDir: { value: new THREE.Vector3(-0.45, 0.78, 0.42) }, uSunCol: C(),
      },
    });
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
    scene.add(this.mesh);

    // lighting (colours/intensities come from the preset)
    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sunDir = new THREE.Vector3(-0.45, 0.78, 0.42).normalize();
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x888888, 1.3);
    this.hemiBase = 1.3;
    scene.add(this.sun, this.sun.target, this.hemi);
    this.flashLight = new THREE.DirectionalLight(0xaab8ff, 0);
    this.flashLight.position.set(0, 100, 0);
    scene.add(this.flashLight);

    scene.fog = new THREE.FogExp2(0xc3d3e4, 0.0017);
    scene.background = new THREE.Color(0x93b4dc);

    this._tmp = new THREE.Vector3();
    this.setShadowQuality(2048, 110);

    this.embers = this._makeEmbers();
    scene.add(this.embers);
    this.setPreset('cloudy');
  }

  /** Switch the whole mood: sky shader, sun & fill light, fog, embers. Safe to call at any time. */
  setPreset(id) {
    const p = SKY_PRESETS[id] || SKY_PRESETS.cloudy;
    this.presetId = SKY_PRESETS[id] ? id : 'cloudy';
    this.preset = p;
    const u = this.mat.uniforms;
    u.uDay.value = p.day ? 1 : 0;
    u.uCover.value = p.cover;
    u.uHorizon.value.copy(toColor(p.horizon)); u.uMid.value.copy(toColor(p.mid)); u.uZenith.value.copy(toColor(p.zenith));
    u.uCloudLit.value.copy(toColor(p.cloudLit)); u.uCloudShade.value.copy(toColor(p.cloudShade)); u.uRidge.value.copy(toColor(p.ridge));
    u.uFog.value.copy(toColor(p.fogColor));
    this.sunDir.set(...p.sunDir).normalize();
    u.uSunDir.value.copy(this.sunDir);
    reliefUniforms.uSun.value.copy(this.sunDir);
    u.uSunCol.value.copy(toColor(p.sunColor));
    this.sun.color.copy(toColor(p.sunColor)); this.sun.intensity = p.sunIntensity;
    this.hemi.color.copy(toColor(p.hemiSky)); this.hemi.groundColor.copy(toColor(p.hemiGround));
    this.hemiBase = p.hemi; this.hemi.intensity = p.hemi;
    this.scene.fog.color.copy(toColor(p.fogColor));
    this.scene.fog.density = p.fog;
    this.scene.background.copy(toColor(p.background));
    this.embers.visible = p.embers;
  }

  /** Fog density for the active camera type (the iso camera sits ~220 m back, so it needs far less haze). */
  fogDensity(iso) { return iso ? this.preset.fogIso : this.preset.fog; }

  setShadowQuality(size, extent) {
    const s = this.sun.shadow;
    s.mapSize.set(size, size);
    if (s.map) { s.map.dispose(); s.map = null; }
    this.extent = extent;
    const c = s.camera;
    c.left = -extent; c.right = extent; c.top = extent; c.bottom = -extent; c.near = 10; c.far = 520;
    c.updateProjectionMatrix();
    s.bias = -0.0006;
    s.normalBias = 0.35;
  }

  enableShadows(on) { this.sun.castShadow = on; }

  /** Keep the sun's shadow frustum centred (texel-snapped) on the action. */
  follow(target, camera) {
    this.mesh.position.copy(camera.position);
    this.mesh.scale.setScalar(camera.isOrthographicCamera ? 1500 : Math.max(10, camera.far * 0.9));
    const texel = (this.extent * 2) / this.sun.shadow.mapSize.x;
    const sx = Math.round(target.x / texel) * texel, sy = Math.round(target.y / texel) * texel, sz = Math.round(target.z / texel) * texel;
    this.sun.target.position.set(sx, sy, sz);
    this.sun.position.set(sx + this.sunDir.x * 260, sy + this.sunDir.y * 260, sz + this.sunDir.z * 260);
  }

  _makeEmbers() {
    const N = 340;               // sparse drifting embers (hellfire sky only)
    const seeds = new Float32Array(N * 4);
    for (let i = 0; i < N; i++) {
      seeds[i * 4] = Math.random(); seeds[i * 4 + 1] = Math.random(); seeds[i * 4 + 2] = Math.random(); seeds[i * 4 + 3] = Math.random();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
    g.setAttribute('seed', new THREE.BufferAttribute(seeds, 4));
    this.emberMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
      uniforms: { uTime: { value: 0 }, uCenter: { value: new THREE.Vector3() }, uScale: { value: 1 }, uSize: { value: 70 }, uWindPos: { value: new THREE.Vector2() } },
      vertexShader: /* glsl */`
        attribute vec4 seed; uniform float uTime; uniform vec3 uCenter; uniform float uScale; uniform float uSize; uniform vec2 uWindPos;
        varying float vA; varying float vH;
        void main(){
          vec3 box = vec3(120.0, 55.0, 120.0) * uScale;
          vec3 p = seed.xyz * box;
          p += vec3(uWindPos.x * (0.55 + seed.w * 0.9) + uTime * 0.35 * seed.x, uTime * (1.2 + seed.w * 2.5), uWindPos.y * (0.55 + seed.w * 0.9) + uTime * 0.3 * seed.z);
          p += vec3(sin(uTime * 0.7 + seed.w * 40.0) * 2.0, 0.0, cos(uTime * 0.6 + seed.y * 30.0) * 2.0);
          p = mod(p - uCenter, box) - box * 0.5 + uCenter;
          vH = seed.w;
          vec4 mv = viewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          float dist = max(1.0, -mv.z);
          gl_PointSize = clamp(uSize * (0.3 + seed.w * 0.8) / dist * uScale, 1.5, 6.5);
          vA = 0.25 + 0.5 * abs(sin(uTime * (0.6 + seed.x * 1.0) + seed.y * 20.0));
        }`,
      fragmentShader: /* glsl */`
        varying float vA; varying float vH;
        void main(){
          vec2 c = gl_PointCoord - 0.5; float d = length(c);
          float a = smoothstep(0.5, 0.0, d) * vA;
          vec3 col = mix(vec3(1.0, 0.35, 0.08), vec3(1.0, 0.75, 0.25), vH);
          gl_FragColor = vec4(col * 1.4, a);
        }`,
    });
    const pts = new THREE.Points(g, this.emberMat);
    pts.frustumCulled = false;
    return pts;
  }

  /** Wind (m/s) pushes the embers: the displacement is integrated so gusts shove them instead of teleporting. */
  setWind(wx, wz, dt) {
    this.windPos = this.windPos || new THREE.Vector2();
    this.windPos.x += wx * dt * 0.9; this.windPos.y += wz * dt * 0.9;
    this.emberMat.uniforms.uWindPos.value.copy(this.windPos);
  }

  update(dt, time, camera, flashAmt = 0) {
    this.mat.uniforms.uTime.value = time;
    this.mat.uniforms.uFlash.value = this.flash;
    this.emberMat.uniforms.uTime.value = time;
    this.emberMat.uniforms.uCenter.value.copy(camera.position);
    const iso = camera.isOrthographicCamera;
    this.emberMat.uniforms.uScale.value = iso ? 2.2 : 1;
    this.flashLight.intensity = this.flash * 5;
    this.hemi.intensity = this.hemiBase + this.flash * 2.2;
    this.flash = Math.max(0, this.flash - dt * 4.5);
  }

  strike() { this.flash = 1; }
}
