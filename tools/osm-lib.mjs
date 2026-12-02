// Turning OpenStreetMap golf data into game holes. Pure geometry (no network): the CLI that fetches the data is tools/osm-courses.mjs.
//
// A hole is the mapped centre line from tee to green (OSM `golf=hole`), in metres on a local flat map (x east, y north). From it:
//   length     the length of the line
//   layout     straight / dogleg / hook / sweeping curve / double dogleg, and which way it bends, from how the heading changes along it
//   water      how much of the hole lies near water (and a "carry" when the line crosses it)
//   bunkers    how many mapped bunkers lie beside the line
//   trees      how much of the line has woods or mapped trees beside it
//
// Map data © OpenStreetMap contributors, ODbL (https://www.openstreetmap.org/copyright).

const R_LAT = 110574, R_LON = 111320;                           // metres per degree
export const YARD = 0.9144;
const rad = (d) => (d * Math.PI) / 180, deg = (r) => (r * 180) / Math.PI;
const quarter = (v) => Math.round(v * 4) / 4;

/** [lat, lon] -> [x, y] metres east / north of (lat0, lon0). */
export const project = (lat, lon, lat0, lon0) => [(lon - lon0) * R_LON * Math.cos(rad(lat0)), (lat - lat0) * R_LAT];

export function lengthOf(pts) { let s = 0; for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return s; }

/** The line sampled every `step` metres from its first point to its last. */
export function resample(pts, step = 5) {
  if (pts.length < 2) return pts.slice();
  const out = [pts[0].slice()];
  let carry = 0;
  for (let i = 1; i < pts.length; i++) {
    let [x0, y0] = pts[i - 1]; const [x1, y1] = pts[i];
    let seg = Math.hypot(x1 - x0, y1 - y0);
    while (carry + seg >= step) {
      const u = (step - carry) / seg;
      x0 += (x1 - x0) * u; y0 += (y1 - y0) * u;
      out.push([x0, y0]);
      seg = Math.hypot(x1 - x0, y1 - y0); carry = 0;
    }
    carry += seg;
  }
  const last = pts[pts.length - 1], tail = out[out.length - 1];
  if (Math.hypot(last[0] - tail[0], last[1] - tail[1]) > step * 0.3) out.push(last.slice());
  return out;
}

const wrap = (a) => ((((a + 180) % 360) + 360) % 360) - 180;

/**
 * Layout of a centre line: { kind, side, turn } with side 1 = bends left, -1 = right (the game's convention), turn = the overall change of
 * heading in degrees (positive = left). Headings are smoothed over about 35 m so a wobbly mapped line does not count as a curve.
 */
export function classifyLayout(pts) {
  const s = resample(pts, 5);
  if (s.length < 8) return { kind: 'straight', side: 1, turn: 0 };
  const hd = []; for (let i = 1; i < s.length; i++) hd.push(deg(Math.atan2(s[i][1] - s[i - 1][1], s[i][0] - s[i - 1][0])));
  const u = [hd[0]]; for (let i = 1; i < hd.length; i++) u.push(u[i - 1] + wrap(hd[i] - hd[i - 1]));         // continuous heading
  const W = 3, us = u.map((_, i) => { let a = 0, n = 0; for (let k = Math.max(0, i - W); k <= Math.min(u.length - 1, i + W); k++) { a += u[k]; n++; } return a / n; });
  const n = us.length, q = Math.max(1, Math.floor(n * 0.2));
  const mean = (a, b) => { let t = 0; for (let i = a; i < b; i++) t += us[i]; return t / (b - a); };
  const turn = mean(n - q, n) - mean(0, q);
  // the biggest rise and the biggest fall of heading along the line (a double dogleg has both)
  let lo = 0, hi = 0, rise = 0, fall = 0, riseAt = 0, fallAt = 0, hiAt = 0, loAt = 0;
  for (let i = 1; i < n; i++) {
    if (us[i] < us[lo]) lo = i; if (us[i] > us[hi]) hi = i;
    if (us[i] - us[lo] > rise) { rise = us[i] - us[lo]; riseAt = lo; }
    if (us[hi] - us[i] > fall) { fall = us[hi] - us[i]; fallAt = hi; }
  }
  void hiAt; void loAt;
  if (rise >= 16 && fall >= 16) return { kind: 'scurve', side: riseAt < fallAt ? 1 : -1, turn };
  const side = turn >= 0 ? 1 : -1, a = Math.abs(turn);
  if (a < 12) return { kind: 'straight', side, turn };
  if (a >= 65) return { kind: 'hook', side, turn };
  let peak = 0; const span = 8;                                                  // the sharpest 40 m of the bend
  for (let i = 0; i + span < n; i++) peak = Math.max(peak, Math.abs(us[i + span] - us[i]));
  return { kind: peak / a >= 0.6 ? 'dogleg' : 'sweeper', side, turn };
}

// ---- features near the line ---------------------------------------------------------------------------
export function distToSegment(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}
export function distToLine(p, pts) { let d = Infinity; for (let i = 1; i < pts.length; i++) d = Math.min(d, distToSegment(p, pts[i - 1], pts[i])); return d; }
export function inPolygon(p, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
/** Distance from a point to a polygon: 0 inside, otherwise to its nearest edge. */
export function distToPolygon(p, ring) { return inPolygon(p, ring) ? 0 : distToLine(p, ring.concat([ring[0]])); }
export const centroid = (ring) => { let x = 0, y = 0; for (const p of ring) { x += p[0]; y += p[1]; } return [x / ring.length, y / ring.length]; };

/**
 * Hazards beside a centre line. `f` = { bunkers: [ring], water: [ring], creeks: [line], woods: [ring], trees: [[x, y]] } in the same metres.
 * Returns { lava, bunkers, trees, carry }: levels 0..2 in quarters (1 = the game's normal amount) and whether the line crosses water.
 */
export function hazards(line, f) {
  const s = resample(line, 5), n = s.length;
  const nBunkers = (f.bunkers || []).filter((r) => distToLine(centroid(r), line) <= 30).length;
  let wet = 0, run = 0, longest = 0;
  for (const p of s) {
    const inside = (f.water || []).some((r) => inPolygon(p, r));
    const near = inside || (f.water || []).some((r) => distToPolygon(p, r) <= 25) || (f.creeks || []).some((c) => distToLine(p, c) <= 12);
    if (near) wet++;
    run = inside ? run + 1 : 0; longest = Math.max(longest, run);
  }
  let crossesCreek = false;
  for (let i = 1; i < s.length && !crossesCreek; i++) for (const c of f.creeks || []) if (segmentsCross(s[i - 1], s[i], c)) { crossesCreek = true; break; }
  let treed = 0;
  for (const p of s) if ((f.woods || []).some((r) => distToPolygon(p, r) <= 15) || (f.trees || []).some((t) => Math.hypot(t[0] - p[0], t[1] - p[1]) <= 12)) treed++;
  const nearTrees = (f.trees || []).filter((t) => distToLine(t, line) <= 25).length;
  return {
    lava: quarter(Math.min(2, (wet / n) * 4)),
    bunkers: quarter(Math.min(2, nBunkers / 5)),
    trees: quarter(Math.min(2, Math.max((treed / n) * 2.5, nearTrees / 14))),
    carry: longest >= 2 || crossesCreek,
  };
}
function segmentsCross(a, b, line) {
  for (let i = 1; i < line.length; i++) {
    const c = line[i - 1], d = line[i];
    const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
    if (o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b)) return true;
  }
  return false;
}

/**
 * One game hole row [name, par, metres, kind, side, lava, bunkers, trees] from a mapped centre line and the features around it.
 * A line that runs across water becomes a "carry" unless it is already a strong bend.
 */
export function holeRow({ name, par, line, features }) {
  const lay = classifyLayout(line), h = hazards(line, features);
  let kind = lay.kind;
  if (h.carry && (kind === 'straight' || kind === 'sweeper')) kind = 'carry';
  return [name, par, Math.round(lengthOf(line)), kind, lay.side, h.lava, h.bunkers, h.trees];
}
