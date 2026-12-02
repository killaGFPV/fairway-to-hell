// Green and fairway speeds: the model (src/speeds.js), what the ball's physics does with it, real courses, random courses.
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { SPEED_DEFAULTS, GREENS_RANGE, cleanSpeeds, randomSpeeds, greenRoll, fairwayRoll, fairwayBounce, greensWord, fairwaysWord, speedText, stimpRoll } from '../src/speeds.js';
import { SURF, SURF_PROPS, surfProps } from '../src/terrain.js';
import { Ball, BALL_R, Colliders } from '../src/physics.js';
import { sanitizeCourse, randomCourse, encodeCourse, decodeCourse } from '../src/courses.js';
import { courseKey } from '../src/records.js';
import { REAL_COURSES, stimpToGame } from '../src/realcourses.js';
import { mulberry32 } from '../src/util.js';

let fails = 0;
const check = (n, ok, x = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!ok) fails++; };

// ---- the model
check('defaults are 7.8 for greens and a medium 0.5 for fairways', SPEED_DEFAULTS.greens === 7.8 && SPEED_DEFAULTS.fairways === 0.5);
check('a course with no speeds gets the defaults', JSON.stringify(cleanSpeeds({})) === JSON.stringify(SPEED_DEFAULTS) && JSON.stringify(cleanSpeeds(null)) === JSON.stringify(SPEED_DEFAULTS));
check('speeds are clamped to their ranges', cleanSpeeds({ greens: 99, fairways: 5 }).greens === GREENS_RANGE[1] && cleanSpeeds({ greens: -3, fairways: -1 }).greens === GREENS_RANGE[0] && cleanSpeeds({ fairways: 5 }).fairways === 1 && cleanSpeeds({ fairways: -2 }).fairways === 0);
check('...and rounded: greens to 0.1, fairways to 0.05', cleanSpeeds({ greens: 8.1234 }).greens === 8.1 && cleanSpeeds({ fairways: 0.4333 }).fairways === 0.45);
check('junk (text, NaN) falls back to the default', cleanSpeeds({ greens: 'fast', fairways: NaN }).greens === 7.8 && cleanSpeeds({ greens: '9.5' }).greens === 9.5 && cleanSpeeds({ greens: null }).greens === 7.8);
check('faster greens roll less: resistance falls as the speed rises', greenRoll(6.5) > greenRoll(7.8) && greenRoll(7.8) > greenRoll(9.5));
check('firmer fairways roll further and bounce more', fairwayRoll(0) > fairwayRoll(0.5) && fairwayRoll(0.5) > fairwayRoll(1) && fairwayBounce(0) < fairwayBounce(1));
check('the words: slow / medium / quick / fast, soft / medium / firm / baked', [6.5, 7.5, 8.3, 9.2].map(greensWord).join() === 'slow,medium,quick,fast' && [0.1, 0.45, 0.7, 0.95].map(fairwaysWord).join() === 'soft,medium,firm,baked');
check('the text a player reads', speedText({ greens: 8.1, fairways: 0.6 }) === 'greens quick (8.1) · fairways firm', speedText({ greens: 8.1, fairways: 0.6 }));

// ---- what it means for the old speeds
const OLD_GREEN = 0.056, OLD_FAIRWAY = 0.45;
check('the old green (0.056) was a real 10 on the Stimpmeter (3 m from the ramp)', Math.abs(stimpRoll(OLD_GREEN) - 3.05) < 0.05, `${stimpRoll(OLD_GREEN).toFixed(2)} m`);
const defGreen = SURF_PROPS[SURF.GREEN].roll;
check('the default green is about 28% slower than the old one (it was too fast)', defGreen / OLD_GREEN > 1.25 && defGreen / OLD_GREEN < 1.32, `${(defGreen / OLD_GREEN).toFixed(2)}x the resistance`);
check('the fastest a random course gets is about the old speed (a little slower), the slowest is clearly slower', greenRoll(9.5) > OLD_GREEN && greenRoll(9.5) < OLD_GREEN * 1.1 && greenRoll(6.5) > OLD_GREEN * 1.4);
const defFw = SURF_PROPS[SURF.FAIRWAY].roll;
check('the default fairway is a little slower than before (10% to 15% more resistance)', defFw / OLD_FAIRWAY > 1.1 && defFw / OLD_FAIRWAY < 1.17, `${(defFw / OLD_FAIRWAY).toFixed(2)}x`);
check('the base table matches the default speeds (so tests and stubs without a course agree)', SURF_PROPS[SURF.GREEN].roll === greenRoll(7.8) && SURF_PROPS[SURF.FAIRWAY].roll === fairwayRoll(0.5) && SURF_PROPS[SURF.TEE].roll === SURF_PROPS[SURF.FAIRWAY].roll);

// ---- the surface table of a course
const fast = surfProps({ greens: 9.5, fairways: 0.9 }), slow = surfProps({ greens: 6.5, fairways: 0.1 });
check('a course table changes the green, fringe, fairway and tee', fast[SURF.GREEN].roll < slow[SURF.GREEN].roll && fast[SURF.FRINGE].roll < slow[SURF.FRINGE].roll && fast[SURF.FAIRWAY].roll < slow[SURF.FAIRWAY].roll && fast[SURF.TEE].roll === fast[SURF.FAIRWAY].roll && fast[SURF.FAIRWAY].e > slow[SURF.FAIRWAY].e);
check('...the fringe stays about five times the green', Math.abs(fast[SURF.FRINGE].roll / fast[SURF.GREEN].roll - 5.4) < 1e-9);
check('...and nothing else (rough, sand, lava, rock) changes', [SURF.ROUGH, SURF.DEEP, SURF.SAND, SURF.LAVA, SURF.SCORCH, SURF.ROCK, SURF.CUP].every((s) => JSON.stringify(fast[s]) === JSON.stringify(SURF_PROPS[s]) && JSON.stringify(slow[s]) === JSON.stringify(SURF_PROPS[s])));
check('the shared table is not touched by a course table', SURF_PROPS[SURF.GREEN].roll === greenRoll(7.8) && fast !== SURF_PROPS);
check('the same speeds give the same table object (cached)', surfProps({ greens: 9.5, fairways: 0.9 }) === fast && surfProps({ greens: 9.54, fairways: 0.91 }) === fast);
check('a course with no speeds gets the default table', surfProps({})[SURF.GREEN].roll === greenRoll(7.8) && surfProps(undefined)[SURF.FAIRWAY].roll === fairwayRoll(0.5));

// ---- the ball on it: flat ground, with a course's surface table on the terrain
function terrain(surf, speeds) {
  return { props: speeds ? surfProps(speeds) : undefined, heightAt: () => 0, surfaceAt: () => surf, inBounds: () => true, normalAt: (x, z, out) => out.set(0, 1, 0), visualHeightAt: () => 0 };
}
const world = (T) => ({ terrain: T, wind: { x: 0, z: 0, speed: 0 }, colliders: new Colliders(), cup: null, enemies: null, obstacles: null, time: 0, pin: null });
/** Roll the ball along the ground at `speed` m/s until it stops; how far did it go? */
function rollOut(T, speed) {
  const b = new Ball(); b.place(0, BALL_R, 0); b.launch(new THREE.Vector3(0, 0, speed), new THREE.Vector3());
  const W = world(T);
  for (let i = 0; i < 4000 && b.state === 'flight'; i++) b.update(1 / 120, W, []);
  return b.pos.z;
}
for (const g of [6.5, 7.8, 9.5]) {
  const d = rollOut(terrain(SURF.GREEN, { greens: g }), 1.83), want = stimpRoll(greenRoll(g));
  check(`a Stimpmeter roll on greens of ${g}: ${want.toFixed(2)} m expected, the ball goes ${d.toFixed(2)} m`, Math.abs(d - want) / want < 0.08);
}
const dSlow = rollOut(terrain(SURF.GREEN, { greens: 6.5 }), 3), dDef = rollOut(terrain(SURF.GREEN), 3), dFast = rollOut(terrain(SURF.GREEN, { greens: 9.5 }), 3);
check('a 3 m/s putt rolls furthest on fast greens, least on slow ones', dSlow < dDef && dDef < dFast, `${dSlow.toFixed(1)} < ${dDef.toFixed(1)} < ${dFast.toFixed(1)} m`);
check('...so a 3 m/s putt on the default green goes about 28% less far than it did on the old one', Math.abs(dDef / (9 / (2 * OLD_GREEN * 9.81)) - 1 / 1.282) < 0.08, `${dDef.toFixed(2)} m vs ${(9 / (2 * OLD_GREEN * 9.81)).toFixed(2)} m`);
const fSoft = rollOut(terrain(SURF.FAIRWAY, { fairways: 0 }), 6), fFirm = rollOut(terrain(SURF.FAIRWAY, { fairways: 1 }), 6);
check('a ball runs further on a firm fairway than a soft one (about 0.60/0.42)', fFirm > fSoft * 1.3 && fFirm < fSoft * 1.55, `${fSoft.toFixed(1)} m soft, ${fFirm.toFixed(1)} m firm`);
function bounceHeight(T) {
  const b = new Ball(); b.place(0, 2.0, 0); b.launch(new THREE.Vector3(0, 0, 0), new THREE.Vector3());
  const W = world(T); let low = false, top = 0;
  for (let i = 0; i < 1500 && b.state === 'flight'; i++) { b.update(1 / 240, W, []); if (b.pos.y < 0.15) low = true; if (low) top = Math.max(top, b.pos.y); if (low && b.vel.y < 0 && top > 0.2) break; }
  return top;
}
check('a dropped ball bounces higher on a firm fairway than a soft one', bounceHeight(terrain(SURF.FAIRWAY, { fairways: 1 })) > bounceHeight(terrain(SURF.FAIRWAY, { fairways: 0 })) * 1.1);
const noProps = rollOut(terrain(SURF.GREEN), 3);
check('a terrain without a course table (a test stub) uses the defaults', Math.abs(noProps - dDef) < 1e-9);
check('the game gives each hole its terrain the course\'s table (main.js loadHole)', /terrain\.props = surfProps\(this\.course\)/.test(readFileSync(new URL('../src/main.js', import.meta.url), 'utf8')));

// ---- courses
const old = { name: 'Old save', enemyRate: 1, windMode: 'breezy', holes: [{ par: 4, kind: 'dogleg', side: 1, length: 250, seed: 7 }] };
const clean = sanitizeCourse(old);
check('a saved course from before speeds gets the default speeds', clean.greens === 7.8 && clean.fairways === 0.5);
check('sanitising clamps and rounds a course\'s speeds', sanitizeCourse({ ...old, greens: 20, fairways: 1.5 }).greens === 10.5 && sanitizeCourse({ ...old, greens: 8.26 }).greens === 8.3);
check('speeds survive the course code (sharing) and a round trip through sanitising', (() => { const c = sanitizeCourse({ ...old, greens: 9.1, fairways: 0.25 }); const d = decodeCourse(encodeCourse(c)); return d.greens === 9.1 && d.fairways === 0.25 && JSON.stringify(sanitizeCourse(d)) === JSON.stringify(d); })());
check('speeds change a course\'s leaderboard key (a different course), a rename does not', courseKey({ ...old, greens: 9 }) !== courseKey(old) && courseKey({ ...old, fairways: 0.9 }) !== courseKey(old) && courseKey({ ...old, name: 'Renamed' }) === courseKey(old));
check('...and the default speeds are the same as none', courseKey({ ...old, greens: 7.8, fairways: 0.5 }) === courseKey(old));

// ---- random courses
const seen = new Set(); let inRange = true, wide = [99, -99], wideF = [9, -9];
for (let s = 1; s <= 200; s++) {
  const c = randomCourse(mulberry32(s * 7919), 9, 'R'), g = c.greens, f = c.fairways;
  seen.add(g + '/' + f);
  inRange = inRange && g >= 6.5 && g <= 9.5 && f >= 0.15 && f <= 0.9 && Math.abs(g * 10 - Math.round(g * 10)) < 1e-6 && Math.abs(f * 20 - Math.round(f * 20)) < 1e-6;
  wide = [Math.min(wide[0], g), Math.max(wide[1], g)]; wideF = [Math.min(wideF[0], f), Math.max(wideF[1], f)];
}
check('a random course has random speeds in range: greens 6.5 to 9.5, fairways 0.15 to 0.9, tidy numbers', inRange);
check('...that really vary from course to course and cover most of the range', seen.size > 100 && wide[0] < 7.0 && wide[1] > 9.0 && wideF[0] < 0.3 && wideF[1] > 0.75, `greens ${wide[0]}..${wide[1]}, fairways ${wideF[0]}..${wideF[1]}, ${seen.size} different pairs`);
const r1 = randomCourse(mulberry32(42), 9, 'R'), r2 = randomCourse(mulberry32(42), 9, 'R');
check('the same seed gives the same course and speeds (multiplayer players share them)', JSON.stringify(r1) === JSON.stringify(r2));
check('random speeds do not disturb the holes: the speeds are drawn after them', JSON.stringify(randomCourse(mulberry32(42), 9, 'R').holes) === JSON.stringify(r1.holes) && r1.holes.length === 9);
check('a random course goes through the server\'s sanitising with its speeds intact', JSON.stringify(sanitizeCourse(r1).greens) === JSON.stringify(r1.greens) && sanitizeCourse(r1).fairways === r1.fairways);

// ---- real courses
const by = (id) => REAL_COURSES.find((r) => r.id === id);
check('every real course has speeds from its counterpart, on the game\'s scale', REAL_COURSES.every((r) => r.course.greens >= 6 && r.course.greens <= 10 && r.course.greens === stimpToGame(r.stimp) && r.course.fairways === r.fairwaySpeed && /Stimpmeter/.test(r.speed)));
check('Augusta has the fastest greens of all, the Old Course the firmest fairways', REAL_COURSES.every((r) => r.course.greens <= by('augusta').course.greens) && REAL_COURSES.every((r) => r.course.fairways <= by('standrews').course.fairways));
check('the famous links and seaside courses play firmer than the Brisbane couch-grass fairways', ['standrews', 'pebble', 'sawgrass'].every((id) => by(id).course.fairways > Math.max(...['rqgc', 'bgc', 'nudgee', 'pacific'].map((b) => by(b).course.fairways))));
check('every real course plays slower than the greens the game had before (and Augusta is within 15% of them)', REAL_COURSES.every((r) => greenRoll(r.course.greens) > OLD_GREEN) && greenRoll(by('augusta').course.greens) < OLD_GREEN * 1.15, `Augusta ${(greenRoll(by('augusta').course.greens) / OLD_GREEN).toFixed(2)}x`);
check('the Brisbane greens are labelled as estimates, the famous ones are not', ['rqgc', 'bgc', 'nudgee', 'pacific'].every((id) => /estimated/.test(by(id).speed)) && ['augusta', 'standrews', 'pebble', 'sawgrass'].every((id) => !/estimated/.test(by(id).speed)));
check('the real course speeds appear in the leaderboard key (four of them differ even with the same holes)', new Set(REAL_COURSES.map((r) => courseKey(r.course))).size === REAL_COURSES.length && courseKey({ ...by('augusta').course, greens: 7.8 }) !== courseKey(by('augusta').course));
check('the real-to-game mapping: 8 ft is 6.0, 12.5 ft is 8.7, and it stays within 6 to 10', stimpToGame(8) === 6 && stimpToGame(12.5) === 8.7 && stimpToGame(30) === 10 && stimpToGame(1) === 6);

console.log(fails ? `\n${fails} FAILED` : '\nall speed checks passed');
process.exit(fails ? 1 : 0);
