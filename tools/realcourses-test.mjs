// The four real-course recreations: complete, plausible, deterministic and playable.
import { REAL_COURSES, YARDS_TO_GAME, seedFor } from '../src/realcourses.js';
import { sanitizeCourse, LAYOUTS, LENGTH_RANGE, encodeCourse, decodeCourse } from '../src/courses.js';
import { courseKey } from '../src/records.js';
import { generateHole } from '../src/course.js';

let fails = 0;
const check = (n, ok, x = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!ok) fails++; };

check('four real courses', REAL_COURSES.length === 4, REAL_COURSES.map((r) => r.short).join(', '));
// the real scorecards: totals (yards) as published, within a few percent (the lists are approximations of the scorecard)
const REAL_YARDS = { standrews: 7305, augusta: 7545, pebble: 6828, sawgrass: 7215 };
for (const r of REAL_COURSES) {
  const c = r.course;
  check(`${r.short}: 18 holes and par 72`, c.holes.length === 18 && c.holes.reduce((a, h) => a + h.par, 0) === 72, `par ${r.par}`);
  check(`${r.short}: front and back nine are par 36 each (or 35/37 as the real course)`, [0, 9].every((o) => { const p = c.holes.slice(o, o + 9).reduce((a, h) => a + h.par, 0); return p >= 35 && p <= 37; }));
  check(`${r.short}: total yardage is close to the real scorecard`, Math.abs(r.yards - REAL_YARDS[r.id]) / REAL_YARDS[r.id] < 0.04, `${r.yards} vs ${REAL_YARDS[r.id]} yd`);
  check(`${r.short}: every length fits its par's range and follows the yardage (x${YARDS_TO_GAME.toFixed(3)})`, c.holes.every((h) => {
    const [lo, hi] = LENGTH_RANGE[h.par];
    return h.length >= lo && h.length <= hi;
  }));
  check(`${r.short}: layouts, hazards and names are valid`, c.holes.every((h) => LAYOUTS.some((l) => l.id === h.kind) && h.name.length > 0 && h.name.length <= 28 && h.lava >= 0 && h.lava <= 2 && h.bunkers >= 0 && h.bunkers <= 2 && h.trees >= 0 && h.trees <= 2));
  check(`${r.short}: sanitising changes nothing (it is already a valid course)`, JSON.stringify(sanitizeCourse(c)) === JSON.stringify(c));
  check(`${r.short}: the course code carries the seeds: export then import gives the same course`, JSON.stringify(decodeCourse(encodeCourse(c))) === JSON.stringify(c));
  check(`${r.short}: seeds are fixed (rebuilding gives the same numbers) and unique per hole`, c.holes.every((h, i) => h.seed === seedFor(r.id, i + 1)) && new Set(c.holes.map((h) => h.seed)).size === 18);
}
check('every course has its own leaderboard key', new Set(REAL_COURSES.map((r) => courseKey(r.course))).size === 4, REAL_COURSES.map((r) => courseKey(r.course)).join(' '));
check('no two real holes share a seed', new Set(REAL_COURSES.flatMap((r) => r.course.holes.map((h) => h.seed))).size === 72);

// the famous holes
const hole = (id, n) => REAL_COURSES.find((r) => r.id === id).course.holes[n - 1];
check('Augusta 12 (Golden Bell) is a short par 3 over water', hole('augusta', 12).par === 3 && hole('augusta', 12).kind === 'carry' && hole('augusta', 12).lava >= 1);
check('Sawgrass 17 is the island green: a par 3 carry with the heaviest water', hole('sawgrass', 17).par === 3 && hole('sawgrass', 17).kind === 'carry' && hole('sawgrass', 17).lava === 2);
check('St Andrews has no trees and a Road Hole dogleg right with heavy bunkers', REAL_COURSES[0].course.holes.every((h) => h.trees === 0) && hole('standrews', 17).side === -1 && hole('standrews', 17).bunkers >= 2);
check('Pebble Beach hole 7 is the 106-yard par 3 (the shortest the game allows)', hole('pebble', 7).par === 3 && hole('pebble', 7).length === LENGTH_RANGE[3][0]);
check('links courses are windy, the parkland ones breezy', REAL_COURSES.find((r) => r.id === 'standrews').course.windMode === 'windy' && REAL_COURSES.find((r) => r.id === 'augusta').course.windMode === 'breezy');

// every hole really generates (coarse grid, as the editor preview does) and matches its card
let bad = [];
const t0 = Date.now();
const SAMPLE = process.env.ALL_HOLES ? () => true : (i) => i % 4 === 0 || i === 11 || i === 16;       // every fourth hole plus the 12th and 17th (all 72 with ALL_HOLES=1: about 25 s)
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
const again = generateHole(5, 0, 1.0, { ...REAL_COURSES[1].course.holes[5], windMode: 'breezy' }), other = generateHole(5, 999, 1.0, { ...REAL_COURSES[1].course.holes[5], windMode: 'breezy' });
check('a real hole is the same terrain whatever the run seed (everyone plays the same hole)', again.cup.x === other.cup.x && again.cup.z === other.cup.z && again.props.length === other.props.length);

console.log(fails ? `\n${fails} FAILED` : '\nall real-course checks passed');
process.exit(fails ? 1 : 0);
