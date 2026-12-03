import { sanitizeCourse } from './courses.js';
import { OSM_DEFS } from './osmcourses.js';
import { cleanSpeeds, greensWord, fairwaysWord } from './speeds.js';

/**
 * Real golf courses, recreated for the apocalypse. Each is the real course's 18 pars and (approximate) yardages from its public
 * scorecard, laid out with the game's hole generator: the yardage is scaled to fit the game's terrain (YARDS_TO_GAME), the layout
 * (straight / dogleg / hook / sweeping curve / carry over water) and the hazards follow the real hole as closely as the generator allows.
 * They are fan recreations, not copies, and are not affiliated with the clubs; edit them in the course editor like any other course.
 *
 * The Brisbane courses (Royal Queensland, The Brisbane Golf Club, Nudgee, Pacific) are generated from OpenStreetMap hole data by
 * tools/osm-courses.mjs (see src/osmcourses.js): their hole lengths are the mapped centrelines in metres, their layouts the shape of those centrelines, their hazards the
 * bunkers, water and trees mapped around each hole. Hole data (c) OpenStreetMap contributors, ODbL.
 *
 * Every hole has a fixed seed (hole number + the course id, hashed), so everybody gets the very same terrain, bunkers and trees, and the
 * course code (the editor's "Export code") carries those seeds: a saved or shared copy is the same course. Records are kept per course.
 */
export const METRES_TO_GAME = 0.72;                       // real metres -> game metres: 72% so a 600-yard par 5 fits the game's longest hole
export const YARDS_TO_GAME = 0.9144 * METRES_TO_GAME;

const fnv = (s) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h >>> 0; };
export const seedFor = (courseId, hole) => fnv(`${courseId}:${hole}`) % 1e9;

// [name, par, yards, layout, bends toward (1 = left, -1 = right), lava (water), bunkers, trees]
const OLD = [
  ['Burn', 4, 376, 'straight', 1, 0.25, 1, 0], ['Dyke', 4, 453, 'straight', 1, 0, 1.25, 0], ['Cartgate Out', 4, 397, 'sweeper', 1, 0, 1, 0],
  ['Ginger Beer', 4, 480, 'sweeper', -1, 0, 1.5, 0], ['Hole o\' Cross Out', 5, 568, 'straight', 1, 0, 1.25, 0], ['Heathery Out', 4, 412, 'dogleg', 1, 0, 1.5, 0],
  ['High Out', 4, 390, 'dogleg', -1, 0, 1.25, 0], ['Short', 3, 175, 'straight', 1, 0, 1.5, 0], ['End', 4, 352, 'straight', 1, 0, 1, 0],
  ['Bobby Jones', 4, 386, 'straight', 1, 0, 1.25, 0], ['High In', 3, 174, 'straight', 1, 0, 2, 0], ['Heathery In', 4, 348, 'straight', 1, 0, 1.25, 0],
  ['Hole o\' Cross In', 4, 465, 'sweeper', 1, 0, 1.5, 0], ['Long', 5, 618, 'sweeper', -1, 0, 2, 0], ['Cartgate In', 4, 455, 'straight', 1, 0, 1.25, 0],
  ['Corner of the Dyke', 4, 423, 'dogleg', -1, 0, 1.5, 0], ['Road', 4, 495, 'hook', -1, 0, 2, 0], ['Tom Morris', 4, 357, 'straight', 1, 0.25, 1.5, 0],
];
const AUGUSTA = [
  ['Tea Olive', 4, 445, 'dogleg', -1, 0, 1, 1.5], ['Pink Dogwood', 5, 575, 'dogleg', 1, 0, 1, 1.5], ['Flowering Peach', 4, 350, 'sweeper', -1, 0, 1, 1.25],
  ['Flowering Crab Apple', 3, 240, 'straight', 1, 0, 1.25, 1], ['Magnolia', 4, 495, 'dogleg', 1, 0, 1.25, 1.5], ['Juniper', 3, 180, 'straight', 1, 0, 1, 1],
  ['Pampas', 4, 450, 'straight', 1, 0, 0.75, 1.75], ['Yellow Jasmine', 5, 570, 'sweeper', 1, 0, 1.5, 1.5], ['Carolina Cherry', 4, 460, 'dogleg', 1, 0, 1, 1.5],
  ['Camellia', 4, 495, 'dogleg', 1, 0, 0.75, 1.5], ['White Dogwood', 4, 520, 'sweeper', 1, 1.5, 0.5, 1.5], ['Golden Bell', 3, 155, 'carry', 1, 1, 1, 1],
  ['Azalea', 5, 510, 'hook', 1, 1.25, 1, 1.5], ['Chinese Fir', 4, 440, 'sweeper', -1, 0, 1.5, 1.5], ['Firethorn', 5, 550, 'carry', 1, 1.25, 1, 1.5],
  ['Redbud', 3, 170, 'carry', 1, 1.5, 1, 1], ['Nandina', 4, 440, 'straight', 1, 0, 1.25, 1.75], ['Holly', 4, 465, 'dogleg', -1, 0, 1.5, 1.5],
];
const PEBBLE = [
  ['Hole 1', 4, 380, 'straight', 1, 0, 1, 1], ['Hole 2', 5, 516, 'sweeper', 1, 0, 1, 1], ['Hole 3', 4, 404, 'straight', 1, 0.5, 1, 1],
  ['Hole 4', 4, 331, 'dogleg', 1, 1, 1, 1], ['Hole 5', 3, 195, 'straight', 1, 1.5, 1, 0.75], ['Hole 6', 5, 523, 'dogleg', -1, 1.5, 1, 0.75],
  ['Hole 7 (Cliffside)', 3, 106, 'carry', 1, 2, 1, 0.25], ['Hole 8', 4, 418, 'carry', 1, 2, 1, 0.5], ['Hole 9', 4, 466, 'sweeper', 1, 1.5, 1, 0.5],
  ['Hole 10', 4, 446, 'sweeper', 1, 1.5, 1, 0.5], ['Hole 11', 4, 390, 'straight', 1, 0, 1, 1.5], ['Hole 12', 3, 202, 'straight', 1, 0, 1.25, 1.25],
  ['Hole 13', 4, 400, 'dogleg', 1, 0, 1, 1.5], ['Hole 14', 5, 580, 'dogleg', -1, 0, 1.25, 1], ['Hole 15', 4, 397, 'straight', 1, 0, 1, 1.5],
  ['Hole 16', 4, 403, 'straight', 1, 0, 1, 1.5], ['Hole 17', 3, 208, 'carry', 1, 1.5, 1.25, 0.5], ['Hole 18 (Seaside)', 5, 543, 'sweeper', 1, 2, 1, 0.25],
];
const SAWGRASS = [
  ['Hole 1', 4, 423, 'dogleg', -1, 0.5, 1, 1.25], ['Hole 2', 5, 532, 'dogleg', 1, 0.5, 1.25, 1.25], ['Hole 3', 3, 177, 'carry', 1, 1.5, 1, 1],
  ['Hole 4', 4, 384, 'dogleg', -1, 1, 1, 1.25], ['Hole 5', 4, 466, 'sweeper', 1, 1, 1, 1.25], ['Hole 6', 4, 393, 'dogleg', -1, 0.5, 1, 1.25],
  ['Hole 7', 4, 442, 'straight', 1, 0.5, 1.25, 1.25], ['Hole 8', 3, 237, 'carry', 1, 1.25, 1, 1], ['Hole 9', 5, 583, 'sweeper', 1, 1, 1.25, 1.25],
  ['Hole 10', 4, 424, 'straight', 1, 0.5, 1, 1.25], ['Hole 11', 5, 558, 'dogleg', 1, 1.5, 1, 1.25], ['Hole 12', 4, 358, 'sweeper', -1, 0.5, 1.25, 1.25],
  ['Hole 13', 3, 181, 'carry', 1, 1.5, 1, 1], ['Hole 14', 4, 481, 'sweeper', 1, 1.25, 1, 1.25], ['Hole 15', 4, 449, 'straight', 1, 0.5, 1.25, 1.25],
  ['Hole 16', 5, 523, 'dogleg', 1, 1.5, 1, 1.25], ['Hole 17 (Island Green)', 3, 137, 'carry', 1, 2, 0.5, 0.5], ['Hole 18', 4, 462, 'dogleg', 1, 1.5, 1, 1.25],
];

const INTERNATIONAL = [
  { id: 'standrews', name: 'Old Course (St Andrews)', short: 'Old Course', windMode: 'windy', holes: OLD, blurb: 'The home of golf: treeless links, double greens, the Road Hole and the Hell bunker. Windy.' },
  { id: 'augusta', name: 'Augusta National', short: 'Augusta', windMode: 'breezy', holes: AUGUSTA, blurb: 'Tall pines, fast greens and Amen Corner: water guards the 11th to 13th and the 15th and 16th.' },
  { id: 'pebble', name: 'Pebble Beach Links', short: 'Pebble Beach', windMode: 'windy', holes: PEBBLE, blurb: 'Cliffs and ocean from the 4th to the 10th, then the 17th and the seaside 18th. Windy.' },
  { id: 'sawgrass', name: 'TPC Sawgrass (Stadium)', short: 'Sawgrass', windMode: 'breezy', holes: SAWGRASS, blurb: 'Water everywhere, and the island green of the 17th.' },
];

/** The Brisbane courses first (generated from OpenStreetMap, in metres), then the famous ones (scorecard yardages). */
const DEFS = [...OSM_DEFS, ...INTERNATIONAL];
const CREDIT = 'Hole data © OpenStreetMap contributors (ODbL)';

/**
 * How fast each course's greens and fairways play, from its real counterpart: [real Stimpmeter reading in feet, fairway firmness 0 soft .. 1 baked].
 * The famous four are the figures usually quoted for them (Augusta's greens are the fastest in golf; the Old Course and Pebble Beach are firm and
 * windblown but slower). The Brisbane clubs are estimates of ordinary club-level conditions on couch/bent greens and soft, dense couch fairways, not
 * measurements. The game plays slower than the real stimp (speeds.js), so a real reading is scaled onto the game's range: STIMP_TO_GAME.
 */
/** The trees each course grows (flora.js): the Brisbane clubs sit among gums, figs and palms; Augusta among pines; Pebble Beach has its windswept cypress. */
const BIOME = { rqgc: 'subtropical', bgc: 'subtropical', nudgee: 'subtropical', pacific: 'subtropical', standrews: 'classic', augusta: 'pines', pebble: 'coastal', sawgrass: 'palms' };

const SPEEDS = {
  rqgc: [10, 0.4], bgc: [9.5, 0.35], nudgee: [9, 0.3], pacific: [9.5, 0.4],
  standrews: [10.5, 0.9], augusta: [12.5, 0.55], pebble: [10.5, 0.75], sawgrass: [11.5, 0.6],
};
export const stimpToGame = (stimp) => Math.round(Math.min(10, Math.max(6, 6 + (stimp - 8) * 0.6)) * 10) / 10;

/** The game course for a definition: scaled yardages or metres, fixed seeds, the course's wind and the normal creature density. */
function build(def) {
  return sanitizeCourse({
    name: def.name, enemyRate: 1, windMode: def.windMode, greens: stimpToGame(SPEEDS[def.id][0]), fairways: SPEEDS[def.id][1], biome: BIOME[def.id],
    holes: def.holes.map(([name, par, yards, kind, side, lava, bunkers, trees], i) => ({
      name, par, kind, side, length: Math.round(yards * (def.metres ? METRES_TO_GAME : YARDS_TO_GAME)), seed: seedFor(def.id, i + 1), lava, bunkers, trees, wind: 3,
    })),
  });
}

/** [{ id, name, short, blurb, windMode, stimp, fairwaySpeed, speed (text), yards (real total), distance ("6,414 m" / "7,545 yd"), par, credit, note, course }] */
export const REAL_COURSES = DEFS.map((d) => {
  const total = d.holes.reduce((a, h) => a + h[2], 0);
  return {
    id: d.id, name: d.name, short: d.short, blurb: d.blurb, windMode: d.windMode,
    yards: d.metres ? Math.round(total / 0.9144) : total,
    distance: `${total.toLocaleString('en-US')} ${d.metres ? 'm' : 'yd'}`,
    par: d.holes.reduce((a, h) => a + h[1], 0),
    stimp: SPEEDS[d.id][0], fairwaySpeed: SPEEDS[d.id][1],
    speed: `Greens about ${SPEEDS[d.id][0]} ft on the Stimpmeter${d.metres ? ' (estimated)' : ''}, plays ${greensWord(stimpToGame(SPEEDS[d.id][0]))} in the game · fairways ${fairwaysWord(SPEEDS[d.id][1])}`,
    credit: d.metres ? CREDIT : '',
    note: d.parInferred?.length ? (d.parInferred.length === d.holes.length ? 'Pars are not on the map: worked out from the hole lengths.' : `Pars of holes ${d.parInferred.join(', ')} worked out from their lengths.`) : '',
    course: build(d),
  };
});
