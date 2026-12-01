import * as THREE from 'three';
import { Sky, SKY_PRESETS } from '../src/sky.js';

const scene = new THREE.Scene();
const sky = new Sky(scene);
let fails = 0;
const check = (n, ok, x = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!ok) fails++; };
const lum = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

// Rough brightness of a mid-green fairway voxel (sRGB 0x2f9a2c) lit by sun + hemisphere, before tone mapping.
// three's Lambert: out = albedo/pi * (sunIntensity * cos * sunColor + hemiIrradiance)
const albedo = new THREE.Color(0x2f9a2c);
const sunCos = (sky_) => Math.max(0, sky_.sunDir.y);                      // flat ground facing up
const lit = (s) => {
  const sunL = lum(s.sun.color) * s.sun.intensity * sunCos(s);
  const hemiL = lum(s.hemi.color) * s.hemiBase;                             // sky-facing surfaces get the sky colour
  return (lum(albedo) / Math.PI) * (sunL + hemiL);
};

const results = {};
for (const id of Object.keys(SKY_PRESETS)) {
  sky.setPreset(id);
  const p = sky.preset;
  const u = sky.mat.uniforms;
  const colsFinite = ['uHorizon', 'uMid', 'uZenith', 'uCloudLit', 'uCloudShade', 'uRidge', 'uFog', 'uSunCol'].every((k) => Number.isFinite(u[k].value.r + u[k].value.g + u[k].value.b));
  check(`${id}: preset applies (finite colours, ${p.day ? 'day' : 'hell'} shader branch)`, colsFinite && u.uDay.value === (p.day ? 1 : 0));
  check(`${id}: fog colour tracks the horizon haze`, scene.fog.color.getHex() === new THREE.Color(p.fogColor).getHex());
  check(`${id}: embers only in hellfire`, sky.embers.visible === !p.day);
  results[id] = { scene: lit(sky), sky: lum(u.uZenith.value), horizon: lum(u.uHorizon.value), cover: p.cover };
}
console.log('\n  preset      lit-grass brightness   zenith   horizon  cloud cover');
for (const [id, r] of Object.entries(results)) console.log(`  ${id.padEnd(10)}  ${r.scene.toFixed(3).padStart(8)}              ${r.sky.toFixed(3)}    ${r.horizon.toFixed(3)}    ${r.cover}`);
check('daytime presets light the ground at least 2.5x brighter than hellfire', ['clear', 'cloudy', 'overcast'].every((id) => results[id].scene > results.hell.scene * 2.5),
  `(${(results.cloudy.scene / results.hell.scene).toFixed(1)}x for cloudy)`);
check('daytime sky is far brighter than hellfire sky', results.cloudy.horizon > results.hell.horizon * 0.6 && results.cloudy.sky > results.hell.sky * 5);
check('cloud cover orders clear < cloudy < overcast', results.clear.cover < results.cloudy.cover && results.cloudy.cover < results.overcast.cover);
check('daytime sky stays under the bloom threshold (no whole-sky glow)', ['clear', 'cloudy', 'overcast'].every((id) => results[id].horizon < SKY_PRESETS[id].bloomThreshold && lum(new THREE.Color(SKY_PRESETS[id].cloudLit)) < SKY_PRESETS[id].bloomThreshold));
sky.setPreset('nonsense');
check('unknown preset falls back to cloudy', sky.presetId === 'cloudy');
console.log(fails ? `\n${fails} FAILED` : '\nall sky checks passed');
process.exit(fails ? 1 : 0);
