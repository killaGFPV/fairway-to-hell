import { mulberry32, rnd, pick } from './util.js';
import { pickLayout, PARS, WIND_MODES } from './course.js';
import { cleanSpeeds, randomSpeeds } from './speeds.js';
import { cleanBiome, randomBiome } from './flora.js';

export { WIND_MODES };
export const WIND_IDS = [...WIND_MODES.map((w) => w.id), 'custom'];

export const LAYOUTS = [
  { id: 'straight', label: 'Straight' },
  { id: 'dogleg', label: 'Dogleg' },
  { id: 'hook', label: 'Sharp Hook' },
  { id: 'scurve', label: 'Double Dogleg' },
  { id: 'sweeper', label: 'Sweeping Curve' },
  { id: 'carry', label: 'Lava Carry' },
];

export const LENGTH_RANGE = { 3: [95, 190], 4: [190, 340], 5: [320, 480] };
export const MAX_HOLES = 18;

const ADJ = ['Ashen', 'Brimstone', 'Cinder', 'Gravedigger\'s', 'Widow\'s', 'Charon\'s', 'Hollow', 'Burning', 'Sulfur', 'Bone', 'Rotten', 'Infernal', 'Wailing', 'Scorched', 'Forsaken', 'Blighted'];
const NOUN = ['Mile', 'Drop', 'Bend', 'Pit', 'Fairway', 'Run', 'Reach', 'Chip', 'Gauntlet', 'Carry', 'Crossing', 'Furnace', 'Ridge', 'Mouth', 'Dogleg', 'Approach'];

export function randomName(rng) { return `${pick(rng, ADJ)} ${pick(rng, NOUN)}`; }

/** A fully concrete hole description: everything the generator needs, nothing left to chance. */
export function randomHoleConfig(rng, index, par) {
  par = par ?? (rng() < 0.22 ? 3 : rng() < 0.7 ? 4 : 5);
  const { kind, side } = pickLayout(rng, par, index);
  const [lo, hi] = LENGTH_RANGE[par];
  const base = par === 3 ? [120, 165] : par === 4 ? [225, 305] : [345, 420];
  return {
    name: randomName(rng), par, kind, side,
    length: Math.round(rnd(rng, base[0], base[1])),
    seed: Math.floor(rng() * 1e9),
    lava: 1, bunkers: 1, trees: 1,
    wind: +(rnd(rng, 1, 4 + index * 0.9)).toFixed(1),
  };
}

export function randomCourse(rng, n = 9, name = 'Random Course', fixedPars = true, windMode = 'breezy') {
  const holes = [];
  for (let i = 0; i < n; i++) holes.push(randomHoleConfig(rng, i, fixedPars ? PARS[i % PARS.length] : undefined));
  const speeds = randomSpeeds(rng);
  return { name, enemyRate: 1, windMode, holes, ...speeds, biome: randomBiome(rng) };      // (drawn last, so the holes of a seed are the same as before)
}

export function cloneCourse(c) { return JSON.parse(JSON.stringify(c)); }

/** Make sure a (possibly hand-edited / imported) course is valid. */
export function sanitizeCourse(c) {
  if (!c || !Array.isArray(c.holes) || !c.holes.length) throw new Error('Course has no holes');
  const holes = c.holes.slice(0, MAX_HOLES).map((h, i) => {
    const par = [3, 4, 5].includes(+h.par) ? +h.par : 4;
    const [lo, hi] = LENGTH_RANGE[par];
    return {
      name: cleanText(h.name, 28) || `Hole ${i + 1}`,
      par,
      kind: LAYOUTS.some((l) => l.id === h.kind) ? h.kind : 'dogleg',
      side: h.side === -1 ? -1 : 1,
      length: Math.min(hi, Math.max(lo, Math.round(+h.length || lo))),
      seed: Number.isFinite(+h.seed) ? Math.floor(+h.seed) : Math.floor(Math.random() * 1e9),
      lava: clamp01(h.lava, 1), bunkers: clamp01(h.bunkers, 1), trees: clamp01(h.trees, 1),
      wind: Math.min(14, Math.max(0, Number.isFinite(+h.wind) ? +h.wind : 3)),
    };
  });
  return {
    name: cleanText(c.name, 40) || 'Custom Course',
    enemyRate: [0.5, 1, 1.6].includes(+c.enemyRate) ? +c.enemyRate : 1,
    windMode: WIND_IDS.includes(c.windMode) ? c.windMode : 'breezy',
    biome: cleanBiome(c.biome),                                         // which trees it grows
    ...cleanSpeeds(c),                                                   // green and fairway speed (a course without them gets the defaults)
    holes,
  };
}
/** Names travel through shared courses and end up in HTML: drop markup characters and control characters. */
export function cleanText(s, max) { return String(s ?? '').replace(/'/g, '\u2019').replace(/[\u0000-\u001f<>&"`]/g, '').replace(/\s+/g, ' ').trim().slice(0, max); }
function clamp01(v, d) { v = Number.isFinite(+v) ? +v : d; return Math.min(2, Math.max(0, v)); }

// ---- persistence ------------------------------------------------------------------------------
const KEY = 'fth_courses';
export function listCourses() {
  try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; }
}
export function saveCourse(course) {
  const all = listCourses();
  all[course.name] = course;
  localStorage.setItem(KEY, JSON.stringify(all));
}
export function deleteCourse(name) {
  const all = listCourses();
  delete all[name];
  localStorage.setItem(KEY, JSON.stringify(all));
}

// ---- share codes ------------------------------------------------------------------------------
export function encodeCourse(course) {
  const json = JSON.stringify(sanitizeCourse(course));
  return 'FTH1:' + btoa(unescape(encodeURIComponent(json)));
}
export function decodeCourse(code) {
  const s = code.trim();
  if (!s.startsWith('FTH1:')) throw new Error('Not a Fairway to Hell course code');
  const json = decodeURIComponent(escape(atob(s.slice(5))));
  return sanitizeCourse(JSON.parse(json));
}


