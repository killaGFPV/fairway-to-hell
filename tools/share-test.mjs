// Shared courses: the same course must be the same course in every browser, whatever voxel quality each player runs.
import { generateHole } from '../src/course.js';
import { Terrain, SURF } from '../src/terrain.js';
import { randomCourse, sanitizeCourse, encodeCourse, decodeCourse, cleanText, WIND_MODES } from '../src/courses.js';
import { mulberry32 } from '../src/util.js';

let fails = 0;
const check = (n, ok, x = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!ok) fails++; };

const CELLS = [0.4, 0.25, 0.175];                 // performance / high / ultra
const course = randomCourse(mulberry32(31), 3, 'Determinism', true, 'windy');
const worst = { nearDiff: 0, nearTotal: 0, cup: 0, wind: 0, bunkers: 0, ponds: 0, propsShared: 1, fairH: 0, greenH: 0, surfMismatchOnTurf: 0, turfSamples: 0 };
for (let i = 0; i < course.holes.length; i++) {
  const hs = CELLS.map((c) => generateHole(i, 777, c, { ...course.holes[i], windMode: course.windMode }));
  const [a, ...rest] = hs;
  const Ts = hs.map((h) => new Terrain(h.terrain, { shadows: false }));
  for (const h of rest) {
    worst.cup = Math.max(worst.cup, Math.hypot(a.cup.x - h.cup.x, a.cup.z - h.cup.z));
    worst.wind = Math.max(worst.wind, Math.abs(a.wind.speed - h.wind.speed), Math.abs(a.wind.angle - h.wind.angle), Math.abs(a.wind.gust - h.wind.gust), Math.abs(a.wind.ph[2] - h.wind.ph[2]));
    worst.bunkers = Math.max(worst.bunkers, Math.abs(a.bunkers.length - h.bunkers.length), a.bunkers.reduce((m, b, k) => Math.max(m, Math.hypot(b.x - h.bunkers[k].x, b.z - h.bunkers[k].z)), 0));
    worst.ponds = Math.max(worst.ponds, Math.abs(a.ponds.length - h.ponds.length), a.ponds.reduce((m, b, k) => Math.max(m, Math.hypot(b.x - h.ponds[k].x, b.z - h.ponds[k].z)), 0));
    const key = (p) => p.type + Math.round(p.x * 10) + ',' + Math.round(p.z * 10);
    const sa = new Set(a.props.map(key));
    for (const p of a.props.concat(h.props)) if (a.pathDist(p.x, p.z) < 30 && !(sa.has(key(p)) && new Set(h.props.map(key)).has(key(p)))) worst.nearDiff++;
    worst.nearTotal += a.props.filter((p) => a.pathDist(p.x, p.z) < 30).length;
    worst.propsShared = Math.min(worst.propsShared, h.props.filter((p) => sa.has(key(p))).length / Math.max(a.props.length, h.props.length));
  }
  // the playable corridor: heights agree between resolutions, and so do the surfaces
  const { px, pz, NS } = a.path;
  for (let s = 0; s <= NS; s += 6) {
    for (const off of [-6, -2, 0, 2, 6]) {
      const x = px[s] + off, z = pz[s];
      const sf = Ts[0].surfaceAt(x, z);
      const turf = sf === SURF.FAIRWAY || sf === SURF.GREEN || sf === SURF.ROUGH || sf === SURF.TEE;
      if (!turf) continue;
      worst.turfSamples++;
      const hh = Ts.map((T) => T.heightAt(x, z));
      worst.fairH = Math.max(worst.fairH, Math.max(...hh) - Math.min(...hh));
      if (Ts[1].surfaceAt(x, z) !== sf || Ts[2].surfaceAt(x, z) !== sf) worst.surfMismatchOnTurf++;
    }
  }
}
console.log('  worst case across', course.holes.length, 'holes x 3 voxel sizes:', JSON.stringify({ ...worst, propsShared: +worst.propsShared.toFixed(3), fairH: +worst.fairH.toFixed(3), cup: +worst.cup.toFixed(6), wind: +worst.wind.toFixed(6) }));
check('the cup is in exactly the same place at every quality', worst.cup < 1e-9);
check('wind speed, direction, gustiness and phase are identical', worst.wind < 1e-9);
check('bunkers and lava ponds are identical', worst.bunkers < 1e-9 && worst.ponds < 1e-9);
check('props within 30 m of the centre line (the ones that affect play): over 99% identical; the odd tree on a voxel boundary may differ', worst.nearDiff <= worst.nearTotal * 2 * 0.01, worst.nearDiff + ' mismatches in ' + worst.nearTotal * 2 + ' comparisons')
check('trees and props overall: at least 97% are the very same ones (the rest differ only on a voxel boundary)', worst.propsShared > 0.97, (worst.propsShared * 100).toFixed(1) + '%');
check('fairway, rough and green heights agree to within 8 cm between voxel sizes', worst.fairH < 0.08, (worst.fairH * 100).toFixed(1) + ' cm over ' + worst.turfSamples + ' samples');
check('...and so do the surface types on the playable turf', worst.surfMismatchOnTurf <= worst.turfSamples * 0.01, worst.surfMismatchOnTurf + ' of ' + worst.turfSamples + ' differ');

// the hole is the same when generated twice, and wind modes still mean what they say
const g1 = generateHole(1, 5, 0.25, { ...course.holes[1], windMode: 'gale' }), g2 = generateHole(1, 5, 0.25, { ...course.holes[1], windMode: 'gale' });
check('the same configuration generates the identical hole every time', g1.cup.x === g2.cup.x && g1.props.length === g2.props.length && g1.terrain.heights.every((v, i) => v === g2.terrain.heights[i]));
for (const m of WIND_MODES) {
  const sp = [...Array(30)].map((_, k) => generateHole(0, k, 1.0, { windMode: m.id, seed: k * 13 + 1, length: 120, par: 3 }).wind.speed);
  check(`wind mode ${m.id}: all 30 holes inside ${m.range ? m.range.join('–') : 'range'} m/s`, m.id === 'off' ? sp.every((v) => v === 0) : sp.every((v) => v >= m.range[0] - 1e-9 && v <= m.range[1] + 1e-9), `min ${Math.min(...sp).toFixed(1)} max ${Math.max(...sp).toFixed(1)}`);
}

// course codes carry everything
const code = encodeCourse(course), back = decodeCourse(code);
const ha = generateHole(2, 1, 0.4, { ...course.holes[2], windMode: course.windMode }), hb = generateHole(2, 99, 0.4, { ...back.holes[2], windMode: back.windMode });
check('a course code reproduces the course exactly (same terrain whatever the run seed)', JSON.stringify(back) === JSON.stringify(sanitizeCourse(course)) && ha.cup.x === hb.cup.x && ha.terrain.heights.every((v, i) => v === hb.terrain.heights[i]));

// names are text, never markup
const evil = sanitizeCourse({ name: '<img src=x onerror=alert(1)>', enemyRate: 1, holes: [{ name: '"><script>x</script>', par: 4, kind: 'dogleg', side: 1, length: 250, seed: 1, lava: 1, bunkers: 1, trees: 1, wind: 3 }] });
check('course and hole names cannot carry HTML', !/[<>"&]/.test(evil.name + evil.holes[0].name), evil.name + ' | ' + evil.holes[0].name);
check('apostrophes survive as typographic ones (Widow’s Drop)', cleanText("Widow's Drop", 28) === 'Widow’s Drop');
check('an empty or all-markup name falls back to a default', sanitizeCourse({ name: '<>', holes: [{ ...evil.holes[0], name: '' }] }).name === 'Custom Course' && sanitizeCourse({ name: 'x', holes: [{ ...evil.holes[0], name: '' }] }).holes[0].name === 'Hole 1');

console.log(fails ? `\n${fails} FAILED` : '\nall shared-course checks passed');
process.exit(fails ? 1 : 0);


