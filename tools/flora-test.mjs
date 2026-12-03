// Trees by biome (src/flora.js) and the wind data for Blender trees (src/treeassets.js slideData), checked without the models.
import * as THREE from 'three';
import { SPECIES, BIOMES, BIOME_IDS, DEFAULT_BIOME, RANDOM_BIOMES, cleanBiome, randomBiome, pickSpecies } from '../src/flora.js';
import { slideData } from '../src/treeassets.js';
import { VoxelModel, TEX, setVoxelDetail } from '../src/voxel.js';
import { generateHole } from '../src/course.js';
import { sanitizeCourse, randomCourse, encodeCourse, decodeCourse } from '../src/courses.js';
import { REAL_COURSES } from '../src/realcourses.js';
import { courseKey } from '../src/records.js';
import { mulberry32 } from '../src/util.js';

setVoxelDetail(1);
let fails = 0;
const check = (n, ok, x = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!ok) fails++; };

// ---- biomes
check('eight species: the classic tree and seven Blender ones', SPECIES.length === 8 && SPECIES[0] === 'classic' && ['gum', 'fig', 'hoop', 'palm', 'jacaranda', 'paperbark', 'cypress'].every((s) => SPECIES.includes(s)));
check('every biome only names known species, with positive weights', BIOME_IDS.every((id) => Object.entries(BIOMES[id].w).every(([s, w]) => SPECIES.includes(s) && w > 0)));
check('unknown or missing biomes become the default (mixed)', cleanBiome('nope') === DEFAULT_BIOME && cleanBiome(undefined) === DEFAULT_BIOME && cleanBiome('') === DEFAULT_BIOME && cleanBiome('__proto__') === DEFAULT_BIOME && cleanBiome('pines') === 'pines');
const sample = (biome, n = 20000) => { const c = {}; const r = mulberry32(7); for (let i = 0; i < n; i++) { const s = pickSpecies(biome, r()); c[s] = (c[s] || 0) + 1; } return c; };
for (const id of BIOME_IDS) {
  const c = sample(id), w = BIOMES[id].w, tot = Object.values(w).reduce((a, b) => a + b, 0);
  check(`${id}: species appear in proportion to their weights (and no others)`, Object.keys(c).every((s) => s in w) && Object.entries(w).every(([s, x]) => Math.abs((c[s] || 0) / 20000 - x / tot) < 0.02), JSON.stringify(Object.fromEntries(Object.entries(c).map(([k, v]) => [k, +(v / 200).toFixed(0)]))));
}
check('pickSpecies covers the edges (0 and just under 1)', pickSpecies('mixed', 0) !== undefined && pickSpecies('mixed', 0.9999999) !== undefined && pickSpecies('classic', 0.5) === 'classic');
check('a classic course only ever grows the classic tree', Object.keys(sample('classic')).join() === 'classic');
check('Brisbane (subtropical) grows no classic tree to speak of, but gums, figs and palms', (() => { const c = sample('subtropical'); return (c.classic || 0) / 20000 < 0.05 && c.gum > 0 && c.fig > 0 && c.palm > 0; })());
check('random biomes are real ones and vary', (() => { const r = mulberry32(3), seen = new Set(); for (let i = 0; i < 200; i++) { const b = randomBiome(r); if (!RANDOM_BIOMES.includes(b)) return false; seen.add(b); } return seen.size === RANDOM_BIOMES.length; })());

// ---- courses carry a biome
const base = { name: 'T', enemyRate: 1, windMode: 'breezy', holes: [{ par: 4, kind: 'dogleg', side: 1, length: 250, seed: 7 }] };
check('a course without a biome gets the default; a valid one is kept; junk is dropped', sanitizeCourse(base).biome === 'mixed' && sanitizeCourse({ ...base, biome: 'coastal' }).biome === 'coastal' && sanitizeCourse({ ...base, biome: 'swamp' }).biome === 'mixed');
check('the biome travels in the course code', decodeCourse(encodeCourse(sanitizeCourse({ ...base, biome: 'palms' }))).biome === 'palms');
check('trees are scenery: the biome does not change the leaderboard key', courseKey({ ...base, biome: 'pines' }) === courseKey({ ...base, biome: 'palms' }) && courseKey(base) === courseKey({ ...base, biome: 'classic' }));
const rc = randomCourse(mulberry32(11), 9, 'R'), rc2 = randomCourse(mulberry32(11), 9, 'R');
check('a random course rolls a biome (same seed, same biome) after its speeds, so its holes and speeds are as before', RANDOM_BIOMES.includes(rc.biome) && rc.biome === rc2.biome && JSON.stringify(rc) === JSON.stringify(rc2));
check('every real course has its own biome (Brisbane subtropical, Augusta pines, Pebble coastal, Sawgrass palms)', REAL_COURSES.find((r) => r.id === 'rqgc').course.biome === 'subtropical' && REAL_COURSES.find((r) => r.id === 'augusta').course.biome === 'pines' && REAL_COURSES.find((r) => r.id === 'pebble').course.biome === 'coastal' && REAL_COURSES.find((r) => r.id === 'sawgrass').course.biome === 'palms' && REAL_COURSES.every((r) => BIOME_IDS.includes(r.course.biome)));

// ---- the hole generator: the species of each lush tree
const cfg = { par: 4, kind: 'dogleg', side: 1, length: 260, seed: 424242, lava: 1, bunkers: 1, trees: 1.5 };
const hole = (biome) => generateHole(0, 0, 1.0, { ...cfg, windMode: 'breezy', biome });
const hs = hole('subtropical'), hc = hole('classic'), hm = hole('mixed');
const lush = (h) => h.props.filter((p) => p.type === 'treeLush');
check('lush trees get a species; other props do not', lush(hs).length > 20 && lush(hs).every((p) => SPECIES.includes(p.species)) && hs.props.filter((p) => p.type !== 'treeLush').every((p) => p.species === undefined));
check('the biome decides which: subtropical has no classic trees but gums, a classic course only classic ones', lush(hc).every((p) => p.species === 'classic') && new Set(lush(hs).map((p) => p.species)).size >= 4 && lush(hs).filter((p) => p.species === 'classic').length <= lush(hs).length * 0.15, [...new Set(lush(hs).map((p) => p.species))].join());
const pos = (h) => h.props.map((p) => [p.type, p.x.toFixed(3), p.z.toFixed(3), p.variant, p.rot.toFixed(4), p.scale.toFixed(4)].join('|')).join('\n');
check('the biome never moves a tree: every prop is in the same place, size and variant whatever the biome', pos(hs) === pos(hc) && pos(hs) === pos(hm));
check('the same biome gives the same species at the same spots (everyone sees the same course)', JSON.stringify(lush(hole('pines')).map((p) => p.species)) === JSON.stringify(lush(hole('pines')).map((p) => p.species)));
check('a hole without a biome (older callers) is the mixed one', JSON.stringify(lush(generateHole(0, 0, 1.0, { ...cfg, windMode: 'breezy' })).map((p) => p.species)) === JSON.stringify(lush(hm).map((p) => p.species)));

// ---- the wind data of a Blender tree is derived from its geometry; it must agree with what the game's own voxel builder makes
function leafBlob(size) {
  const m = new VoxelModel();
  m.defTex = TEX.WOOD; for (let y = 0; y < 4; y++) m.set(0, y, 0, 0x7a5535);
  m.defTex = TEX.LEAF;
  for (let x = -3; x <= 3; x++) for (let y = 4; y <= 7; y++) for (let z = -3; z <= 3; z++) if (x * x + (y - 5) * (y - 5) * 2 + z * z <= 11) m.set(x, y, z, 0x46b43c);
  m.set(0, 8, 0, 0x46b43c);                                     // a lone leaf on top
  return m.build(size, [0, 0, 0], { sub: 1, slide: true });
}
const size = 0.25, ref = leafBlob(size);
const stripped = ref.clone(); stripped.deleteAttribute('vsl');
const mine = slideData(stripped, size), want = ref.attributes.vsl.array;
let sameAxis = 0, sameSize = 0, leafVerts = 0, zeroOk = true, flagOk = true;
for (let i = 0; i < ref.attributes.position.count; i++) {
  const leaf = want[i * 4 + 3] === 255;
  if (!leaf) { if (mine[i * 4] || mine[i * 4 + 1] || mine[i * 4 + 2] || mine[i * 4 + 3]) zeroOk = false; continue; }
  leafVerts++;
  if (mine[i * 4 + 3] !== 255) flagOk = false;
  if (mine[i * 4 + 2] === want[i * 4 + 2]) sameAxis++;
  if (mine[i * 4 + 1] === want[i * 4 + 1]) sameSize++;
}
check('the blob has leaf and bark vertices', leafVerts > 200 && leafVerts < ref.attributes.position.count);
check('bark vertices carry no wind data and every leaf vertex is flagged', zeroOk && flagOk);
check('every leaf voxel gets the same size byte as the game\'s builder', sameSize === leafVerts, `${sameSize}/${leafVerts}`);
check('...and the same slide axis (the face it lies on), including the lone leaf and the edges', sameAxis === leafVerts, `${sameAxis}/${leafVerts}`);
const seeds = new Set(); for (let i = 0; i < mine.length; i += 4) if (mine[i + 3]) seeds.add(mine[i]);
check('voxels get different seeds (so they do not all move together)', seeds.size > 40, `${seeds.size} different`);
const same = new Set(); const tri = stripped.index.array;
let consistent = true;
for (let t = 0; t + 2 < tri.length; t += 3) { const a = mine[tri[t] * 4], b = mine[tri[t + 1] * 4], c = mine[tri[t + 2] * 4]; if (!(a === b && b === c)) consistent = false; same.add(a); }
check('the three corners of a triangle always agree (one voxel, one motion)', consistent);
check('slideData is deterministic', JSON.stringify([...slideData(stripped, size).slice(0, 400)]) === JSON.stringify([...mine.slice(0, 400)]));
void THREE;

console.log(fails ? `\n${fails} FAILED` : '\nall flora checks passed');
process.exit(fails ? 1 : 0);
