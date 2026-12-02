// tools/osm-lib.mjs: turning a mapped hole (a centre line plus bunkers, water and woods) into a game hole, checked on shapes with known answers.
import { project, lengthOf, resample, classifyLayout, hazards, holeRow, inPolygon, distToLine, YARD } from './osm-lib.mjs';

let fails = 0;
const check = (n, ok, x = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!ok) fails++; };
const rad = (d) => (d * Math.PI) / 180;

/** A line from the origin heading north: legs of [metres, turn in degrees (+ = left) after the leg]. */
function line(legs, start = [0, 0], heading = 90) {
  const pts = [start.slice()]; let [x, y] = start, h = heading;
  for (const [len, turn] of legs) { x += Math.cos(rad(h)) * len; y += Math.sin(rad(h)) * len; pts.push([x, y]); h += turn; }
  return pts;
}
const arc = (total, len = 400, n = 20) => line(Array.from({ length: n }, () => [len / n, total / n]));
const box = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

// projection and length
const [px, py] = project(-27.5, 153.0 + 0.001, -27.5, 153.0);
check('projection: 0.001 degrees of longitude at Brisbane is about 99 m east', Math.abs(px - 98.7) < 1 && Math.abs(py) < 1e-9, px.toFixed(1));
check('projection: 0.001 degrees of latitude is about 110.6 m north', Math.abs(project(-27.499, 153, -27.5, 153)[1] - 110.574) < 0.01);
check('length of a polyline, and the yard', Math.abs(lengthOf(line([[300, 0], [100, 0]])) - 400) < 1e-6 && YARD === 0.9144);
const rs = resample(line([[100, 0]]), 5);
check('resampling is uniform and keeps the end', rs.length === 21 && Math.abs(Math.hypot(rs[1][0] - rs[0][0], rs[1][1] - rs[0][1]) - 5) < 1e-9 && Math.abs(rs[20][1] - 100) < 1e-9);

// layouts
const lay = (p) => classifyLayout(p);
check('a straight line is straight', lay(line([[400, 0]])).kind === 'straight');
check('a slightly wobbly mapped line is still straight', lay(line([[100, 4], [100, -6], [100, 5], [100, -3]])).kind === 'straight');
const dl = lay(line([[200, 45], [200, 0]]));
check('a 45 degree bend to the left halfway is a dogleg left', dl.kind === 'dogleg' && dl.side === 1 && dl.turn > 30, JSON.stringify(dl));
const dr = lay(line([[200, -45], [200, 0]]));
check('...and to the right a dogleg right', dr.kind === 'dogleg' && dr.side === -1 && dr.turn < -30);
check('a 90 degree turn is a hook', lay(line([[200, 90], [150, 0]])).kind === 'hook' && lay(line([[200, -90], [150, 0]])).side === -1);
const sw = lay(arc(50));
check('a gentle constant curve is a sweeping curve (bending the way it turns)', sw.kind === 'sweeper' && sw.side === 1, JSON.stringify(sw));
check('...to the right as well', lay(arc(-50)).kind === 'sweeper' && lay(arc(-50)).side === -1);
const sl = lay(line([[130, 35], [140, -70], [130, 0]]));
check('a left bend followed by a right bend is a double dogleg that starts left', sl.kind === 'scurve' && sl.side === 1, JSON.stringify(sl));
check('...and right then left starts right', lay(line([[130, -35], [140, 70], [130, 0]])).side === -1);
check('a short line is straight, not an error', lay([[0, 0], [20, 0]]).kind === 'straight');

// hazards
const L = line([[400, 0]]);                                   // north from the origin, 400 m
const ring = (x, y, r = 4) => box(x - r, y - r, x + r, y + r);
const h0 = hazards(L, {});
check('no features: no hazards', h0.lava === 0 && h0.bunkers === 0 && h0.trees === 0 && h0.carry === false);
check('bunkers beside the line count (5 is the normal amount), far ones do not', hazards(L, { bunkers: [10, 20, 30, 40, 50].map((y) => ring(12, y * 4)) }).bunkers === 1 && hazards(L, { bunkers: [ring(150, 100)] }).bunkers === 0);
check('lots of bunkers cap at 2', hazards(L, { bunkers: Array.from({ length: 30 }, (_, i) => ring(10, i * 12)) }).bunkers === 2);
const lake = box(-60, 150, 60, 230);                          // straight across the line
const hz = hazards(L, { water: [lake] });
check('water across the line is a carry with water along part of the hole', hz.carry === true && hz.lava > 0, JSON.stringify(hz));
const beside = hazards(L, { water: [box(15, 100, 60, 300)] });
check('water beside the line (within 25 m) adds water but no carry', beside.carry === false && beside.lava > 0, JSON.stringify(beside));
check('water far away does nothing', hazards(L, { water: [box(100, 100, 160, 300)] }).lava === 0);
const creek = hazards(L, { creeks: [[[-50, 200], [50, 200]]] });
check('a creek that crosses the line is a carry', creek.carry === true);
check('a creek running beside it is not', hazards(L, { creeks: [[[40, 0], [40, 400]]] }).carry === false);
check('woods along the hole give trees; a few mapped trees give some', hazards(L, { woods: [box(10, 0, 40, 400)] }).trees >= 1.5 && hazards(L, { trees: Array.from({ length: 14 }, (_, i) => [8, i * 25]) }).trees >= 1);
check('levels come in quarters between 0 and 2', [hz.lava, hz.bunkers, hz.trees, beside.lava].every((v) => v >= 0 && v <= 2 && Math.abs(v * 4 - Math.round(v * 4)) < 1e-9));
check('geometry helpers', inPolygon([0, 0], box(-1, -1, 1, 1)) && !inPolygon([5, 5], box(-1, -1, 1, 1)) && distToLine([3, 0], [[0, -5], [0, 5]]) === 3);

// a whole row
const row = holeRow({ name: 'Hole 7', par: 4, line: L, features: { water: [lake], bunkers: [ring(12, 100), ring(-12, 200)] } });
check('a hole row: name, par, metres, layout, bend, water, bunkers, trees', row[0] === 'Hole 7' && row[1] === 4 && row[2] === 400 && row[3] === 'carry' && row.length === 8, JSON.stringify(row));
check('a straight hole over water becomes a carry, but a hook over water stays a hook', holeRow({ name: 'a', par: 4, line: line([[200, 90], [150, 0]]), features: { water: [box(-80, 100, 80, 300)] } })[3] === 'hook');
check('a hole with nothing around it', JSON.stringify(holeRow({ name: 'x', par: 3, line: line([[150, 0]]), features: {} })) === JSON.stringify(['x', 3, 150, 'straight', 1, 0, 0, 0]));

console.log(fails ? `\n${fails} FAILED` : '\nall OSM geometry checks passed');
process.exit(fails ? 1 : 0);
