// The real-course recreations (four famous ones and four measured from Brisbane map data): complete, plausible, deterministic and playable.
import { REAL_COURSES, YARDS_TO_GAME, seedFor } from '../src/realcourses.js';
import { sanitizeCourse, LAYOUTS, LENGTH_RANGE, encodeCourse, decodeCourse } from '../src/courses.js';
import { courseKey } from '../src/records.js';
import { generateHole } from '../src/course.js';

let fails = 0;
const check = (n, ok, x = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!ok) fails++; };

const OSM = REAL_COURSES.filter((r) => r.credit), FAMOUS = REAL_COURSES.filter((r) => !r.credit);
check('eight real courses: four measured from Brisbane map data, four famous ones', REAL_COURSES.length === 8 && OSM.length === 4 && FAMOUS.length === 4, REAL_COURSES.map((r) => r.short).join(', '));
check('the Brisbane ones: Royal Queensland, The Brisbane Golf Club, Nudgee, Pacific', ['Royal Queensland', 'Brisbane GC', 'Nudgee', 'Pacific'].every((n) => OSM.some((r) => r.short === n)));
// the famous scorecards: totals (yards) as published, within a few percent (the lists are approximations of the scorecard)
const REAL_YARDS = { standrews: 7305, augusta: 7545, pebble: 6828, sawgrass: 7215 };
for (const r of REAL_COURSES) {
  const c = r.course, osm = !!r.credit;
  const par = c.holes.reduce((a, h) => a + h.par, 0);
  check(`${r.short}: 18 holes and ${osm ? 'a real-course par (68 to 74)' : 'par 72'}`, c.holes.length === 18 && (osm ? par >= 68 && par <= 74 : par === 72), `par ${par}`);
  if (!osm) check(`${r.short}: front and back nine are par 36 each (or 35/37 as the real course)`, [0, 9].every((o) => { const p = c.holes.slice(o, o + 9).reduce((a, h) => a + h.par, 0); return p >= 35 && p <= 37; }));
  if (!osm) check(`${r.short}: total yardage is close to the real scorecard`, Math.abs(r.yards - REAL_YARDS[r.id]) / REAL_YARDS[r.id] < 0.04, `${r.yards} vs ${REAL_YARDS[r.id]} yd`);
  else check(`${r.short}: the mapped length is a real course's (5.5 to 7.2 km) and is credited to OpenStreetMap`, r.yards * 0.9144 > 5500 && r.yards * 0.9144 < 7200 && /m$/.test(r.distance) && /OpenStreetMap/.test(r.credit), `${r.distance}`);
  check(`${r.short}: every length fits its par's range`, c.holes.every((h) => {
    const [lo, hi] = LENGTH_RANGE[h.par];
    return h.length >= lo && h.length <= hi;
  }));
  check(`${r.short}: layouts, hazards and names are valid`, c.holes.every((h) => LAYOUTS.some((l) => l.id === h.kind) && h.name.length > 0 && h.name.length <= 28 && h.lava >= 0 && h.lava <= 2 && h.bunkers >= 0 && h.bunkers <= 2 && h.trees >= 0 && h.trees <= 2));
  check(`${r.short}: sanitising changes nothing (it is already a valid course)`, JSON.stringify(sanitizeCourse(c)) === JSON.stringify(c));
  check(`${r.short}: the course code carries the seeds: export then import gives the same course`, JSON.stringify(decodeCourse(encodeCourse(c))) === JSON.stringify(c));
  check(`${r.short}: seeds are fixed (rebuilding gives the same numbers) and unique per hole`, c.holes.every((h, i) => h.seed === seedFor(r.id, i + 1)) && new Set(c.holes.map((h) => h.seed)).size === 18);
}
// the Brisbane courses really come from the map: varied layouts and real hazards, not a template
for (const r of OSM) {
  const hs = r.course.holes;
  check(`${r.short} (map data): several kinds of hole, some water, some bunkers, hole lengths that vary`, new Set(hs.map((h) => h.kind)).size >= 2 && hs.some((h) => h.lava >= 1) && hs.some((h) => h.bunkers > 0) && new Set(hs.map((h) => h.length)).size >= 12, [...new Set(hs.map((h) => h.kind))].join(','));
}
check('Royal Queensland says two of its pars were worked out from the hole lengths', /5, 6/.test(OSM.find((r) => r.id === 'rqgc').note) && OSM.filter((r) => r.id !== 'rqgc').every((r) => r.note === ''));
check('every course has its own leaderboard key', new Set(REAL_COURSES.map((r) => courseKey(r.course))).size === REAL_COURSES.length, REAL_COURSES.map((r) => courseKey(r.course)).join(' '));
check('no two real holes share a seed', new Set(REAL_COURSES.flatMap((r) => r.course.holes.map((h) => h.seed))).size === REAL_COURSES.length * 18);

// the famous holes
const hole = (id, n) => REAL_COURSES.find((r) => r.id === id).course.holes[n - 1];
check('Augusta 12 (Golden Bell) is a short par 3 over water', hole('augusta', 12).par === 3 && hole('augusta', 12).kind === 'carry' && hole('augusta', 12).lava >= 1);
check('Sawgrass 17 is the island green: a par 3 carry with the heaviest water', hole('sawgrass', 17).par === 3 && hole('sawgrass', 17).kind === 'carry' && hole('sawgrass', 17).lava === 2);
check('St Andrews has no trees and a Road Hole dogleg right with heavy bunkers', REAL_COURSES.find((r) => r.id === 'standrews').course.holes.every((h) => h.trees === 0) && hole('standrews', 17).side === -1 && hole('standrews', 17).bunkers >= 2);
check('Pebble Beach hole 7 is the 106-yard par 3 (the shortest the game allows)', hole('pebble', 7).par === 3 && hole('pebble', 7).length === LENGTH_RANGE[3][0]);
check('links courses are windy, the parkland ones breezy', REAL_COURSES.find((r) => r.id === 'standrews').course.windMode === 'windy' && REAL_COURSES.find((r) => r.id === 'augusta').course.windMode === 'breezy');

// every hole really generates (coarse grid, as the editor preview does) and matches its card
let bad = [];
const t0 = Date.now();
const SAMPLE = process.env.ALL_HOLES ? () => true : (i) => i % 6 === 0 || i === 11 || i === 16;       // every sixth hole plus the 12th and 17th (every hole with ALL_HOLES=1: about 45 s)
let generated = 0;
for (const r of REAL_COURSES) r.course.holes.forEach((h, i) => {
  if (!SAMPLE(i)) return;
  generated++;
  try {
    const g = generateHole(i, 0, 1.0, { ...h, windMode: r.course.windMode });
    if (g.par !== h.par || !(g.length > h.length * 0.8 && g.length < h.length * 1.3)) bad.push(`${r.id} ${i + 1}: par ${g.par}, length ${g.length?.toFixed(0)} vs ${h.length}`);
  } catch (e) { bad.push(`${r.id} ${i + 1}: ${e.message}`); }
});
check(`${generated} sampled holes generate, with the right par and about the right length`, bad.length === 0, bad.slice(0, 3).join(' | ') || `${Date.now() - t0} ms`);
const again = generateHole(5, 0, 1.0, { ...REAL_COURSES.find((r) => r.id === 'augusta').course.holes[5], windMode: 'breezy' }), other = generateHole(5, 999, 1.0, { ...REAL_COURSES.find((r) => r.id === 'augusta').course.holes[5], windMode: 'breezy' });
check('a real hole is the same terrain whatever the run seed (everyone plays the same hole)', again.cup.x === other.cup.x && again.cup.z === other.cup.z && again.props.length === other.props.length);

console.log(fails ? `\n${fails} FAILED` : '\nall real-course checks passed');
process.exit(fails ? 1 : 0);
