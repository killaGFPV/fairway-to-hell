// Real Brisbane courses from OpenStreetMap.
//   node tools/osm-courses.mjs scan        which Brisbane-area courses have their holes mapped (par + hole number), and how completely
//   node tools/osm-courses.mjs build       fetch the chosen courses and write src/osmcourses.js (hole lengths, layouts and hazards from the map)
// Raw answers are cached in tools/osm-cache/ (git-ignored), so re-running does not hit the server again.
// Map data © OpenStreetMap contributors, ODbL (https://www.openstreetmap.org/copyright). The game only ever reads the generated file.
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { project, holeRow, lengthOf, YARD } from './osm-lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const CACHE = join(here, 'osm-cache');
const API = 'https://overpass-api.de/api/interpreter';
const UA = 'fairway-to-hell-course-builder/1.0 (hobby golf game; one-off data fetch)';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The Brisbane-area candidates (OSM way/relation ids of the course areas). */
export const CANDIDATES = {
  'w16293350': 'The Brisbane Golf Club', 'r13987567': 'Royal Queensland Golf Club', 'r1753696': 'Indooroopilly Golf Course', 'w24418592': 'Virginia Golf Club',
  'w30176263': 'Nudgee Golf Club', 'w38459377': 'Keperra Golf Course', 'w28162890': 'Wynnum Golf Club', 'r1668736': 'Pacific Golf Club', 'w312525867': 'Gailes Golf Club',
  'r1627150': 'Bulimba Golf Club', 'w17599539': 'Ashgrove Golf Club', 'w301068724': 'Corinda Golf Course', 'r4186266': 'Oxley Golf Club', 'w24783464': 'Jindalee Golf Club',
  'r1753670': 'Saint Lucia Golf Links', 'w24518231': 'Sandgate Golf Club', 'w178005928': 'Wantima Country Club', 'w24783460': 'McLeod Country Golf Course', 'r16233650': 'Pine Rivers Golf Club',
};

async function overpass(query, key) {
  mkdirSync(CACHE, { recursive: true });
  const file = join(CACHE, key + '.json');
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
  for (let attempt = 0; attempt < 5; attempt++) {
    const r = await fetch(API, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': UA }, body: 'data=' + encodeURIComponent(query) });
    if (r.ok) { const j = await r.json(); writeFileSync(file, JSON.stringify(j)); await sleep(1500); return j; }
    if (r.status === 429 || r.status >= 500) { await sleep(8000 * (attempt + 1)); continue; }
    throw new Error(`Overpass said ${r.status}: ${(await r.text()).slice(0, 200)}`);
  }
  throw new Error('Overpass kept refusing: try again later');
}

const areaOf = (id) => `${id[0] === 'r' ? 'relation' : 'way'}(id:${id.slice(1)});map_to_area->.a;`;
const holesQuery = (id, geom) => `[out:json][timeout:90];${areaOf(id)}way["golf"="hole"](area.a);out ${geom ? 'geom ' : ''}tags;`;

const lenMetres = (geom) => lengthOf(geom.map((p) => project(p.lat, p.lon, geom[0].lat, geom[0].lon)));
/** A hole mapped without its par: 3 up to 250 yd, 4 up to 470, else 5 (the usual scorecard bands). Recorded in the output as inferred. */
export const inferPar = (yards) => (yards <= 250 ? 3 : yards <= 470 ? 4 : 5);

/**
 * Group a course's mapped holes by hole number: the longest line wins when a number is mapped twice (alternative tees, practice holes).
 * A hole with a number but no par tag keeps its place (with the par worked out from its length) when the course's geometry is loaded.
 */
export function holesOf(elements) {
  const by = new Map();
  for (const e of elements) {
    if (e.type !== 'way' || e.tags?.golf !== 'hole') continue;
    const ref = parseInt(e.tags.ref, 10);
    if (!(ref >= 1 && ref <= 18)) continue;
    let par = parseInt(e.tags.par, 10), inferred = false;
    const len = e.geometry ? lenMetres(e.geometry) : 0;
    if (![3, 4, 5].includes(par)) { if (!e.geometry) continue; par = inferPar(len / YARD); inferred = true; }
    const cur = by.get(ref);
    if (!cur || len > cur.len) by.set(ref, { ref, par, inferred, name: e.tags.name || '', len, e });
  }
  return by;
}

async function scan() {
  console.log('course'.padEnd(34), 'holes with par+ref'.padEnd(20), 'par');
  for (const [id, name] of Object.entries(CANDIDATES)) {
    try {
      const j = await overpass(holesQuery(id, false), `scan-${id}`);
      const by = holesOf(j.elements);
      const par = [...by.values()].reduce((a, h) => a + h.par, 0);
      const refs = [...by.keys()].sort((a, b) => a - b);
      console.log(name.padEnd(34), `${by.size} (${refs.length ? refs[0] + '..' + refs[refs.length - 1] : '-'})`.padEnd(20), par);
    } catch (e) { console.log(name.padEnd(34), 'error: ' + e.message); }
  }
}

/** Fetch everything around the mapped holes of one course and turn each hole into a game row. */
async function buildCourse(id) {
  const j = await overpass(holesQuery(id, true), `holes-${id}`);
  const by = holesOf(j.elements);
  if (by.size < 9) throw new Error(`only ${by.size} holes mapped`);
  const all = [...by.values()];
  const lats = all.flatMap((h) => h.e.geometry.map((p) => p.lat)), lons = all.flatMap((h) => h.e.geometry.map((p) => p.lon));
  const pad = 0.0015;
  const box = `${Math.min(...lats) - pad},${Math.min(...lons) - pad},${Math.max(...lats) + pad},${Math.max(...lons) + pad}`;
  const lat0 = (Math.min(...lats) + Math.max(...lats)) / 2, lon0 = (Math.min(...lons) + Math.max(...lons)) / 2;
  const feat = await overpass(`[out:json][timeout:120];(
    way["golf"="bunker"](${box});way["golf"~"^(water_hazard|lateral_water_hazard)$"](${box});way["natural"="water"](${box});relation["natural"="water"](${box});
    way["waterway"~"^(stream|river|canal|drain|ditch)$"](${box});way["natural"="wood"](${box});way["landuse"="forest"](${box});node["natural"="tree"](${box});way["natural"="tree_row"](${box});
  );out geom tags;`, `feat-${id}`);
  const P = (g) => project(g.lat, g.lon, lat0, lon0);
  const ring = (e) => (e.geometry || []).map(P);
  const features = { bunkers: [], water: [], creeks: [], woods: [], trees: [] };
  for (const e of feat.elements) {
    const t = e.tags || {};
    if (e.type === 'node') { if (t.natural === 'tree') features.trees.push(P(e)); continue; }
    if (e.type === 'relation') { for (const m of e.members || []) if (m.role === 'outer' && m.geometry?.length > 3) features.water.push(m.geometry.map(P)); continue; }
    if (!e.geometry || e.geometry.length < 2) continue;
    if (t.golf === 'bunker') features.bunkers.push(ring(e));
    else if (t.natural === 'water' || /water_hazard/.test(t.golf || '')) features.water.push(ring(e));
    else if (t.waterway) features.creeks.push(ring(e));
    else if (t.natural === 'wood' || t.landuse === 'forest') features.woods.push(ring(e));
    else if (t.natural === 'tree_row') for (const p of ring(e)) features.trees.push(p);
  }
  const rows = [];
  for (let n = 1; n <= 18; n++) {
    const h = by.get(n);
    if (!h) break;
    rows.push(holeRow({ name: h.name && !/^hole\b/i.test(h.name) ? h.name : `Hole ${n}`, par: h.par, line: h.e.geometry.map(P), features }));
  }
  if (rows.length !== by.size) throw new Error(`holes are numbered ${[...by.keys()].join(',')}: not a complete 1..${by.size}`);
  const inferred = [...by.values()].filter((h) => h.inferred).map((h) => h.ref);
  // OSM often has no trees mapped at all: an untreed result would be a guess in the other direction, so use the game's normal amount and say so
  const treesMapped = features.woods.length + features.trees.length >= 40;          // a couple of features a hole at least, or the map says nothing about trees
  if (!treesMapped) for (const r of rows) r[7] = 1;
  const BANDS = { 3: [60, 260], 4: [220, 520], 5: [400, 720] };
  const odd = rows.map((r, i) => { const yd = Math.round(r[2] / YARD); return yd < BANDS[r[1]][0] || yd > BANDS[r[1]][1] ? `hole ${i + 1}: par ${r[1]} but ${r[2]} m (${yd} yd) mapped` : null; }).filter(Boolean);
  return { rows, inferred, treesMapped, odd, counts: Object.fromEntries(Object.entries(features).map(([k, v]) => [k, v.length])) };
}

/** What goes into the game: the courses chosen from the scan, with the wind that suits the place. */
export const CHOSEN = [
  { osm: 'r13987567', id: 'rqgc', name: 'Royal Queensland Golf Club', short: 'Royal Queensland', windMode: 'breezy', place: 'Eagle Farm, on the Brisbane River flats' },
  { osm: 'w16293350', id: 'bgc', name: 'The Brisbane Golf Club', short: 'Brisbane GC', windMode: 'breezy', place: 'Yeerongpilly, south of the city' },
  { osm: 'w30176263', id: 'nudgee', name: 'Nudgee Golf Club', short: 'Nudgee', windMode: 'breezy', place: 'Nudgee, near Moreton Bay' },
  { osm: 'r1668736', id: 'pacific', name: 'Pacific Golf Club (Carindale)', short: 'Pacific', windMode: 'breezy', place: 'Carindale, in the eastern suburbs' },
];

async function build() {
  const out = [];
  for (const c of CHOSEN) {
    process.stdout.write(`${c.name}… `);
    const { rows, inferred, treesMapped, odd, counts } = await buildCourse(c.osm);
    for (const w of odd) console.log('   ! ' + w + ' (kept as mapped; the game clamps it to the length range for that par)');
    const par = rows.reduce((a, r) => a + r[1], 0), metres = rows.reduce((a, r) => a + r[2], 0);
    console.log(`${rows.length} holes, par ${par}, ${metres} m`, inferred.length ? `(par of hole ${inferred.join(', ')} estimated)` : '', JSON.stringify(counts));
    const wet = rows.filter((r) => r[5] >= 1).length, bunk = rows.filter((r) => r[6] >= 1.25).length, tree = rows.filter((r) => r[7] >= 1).length;
    const blurb = `${c.place}. Lengths, bends and hazards measured from the real map: ${wet} hole${wet === 1 ? '' : 's'} beside water, ${bunk} heavily bunkered${treesMapped ? `, ${tree} tree-lined.` : '. Trees are not mapped there, so the tree cover is typical, not measured.'}`;
    out.push({ id: c.id, name: c.name, short: c.short, windMode: c.windMode, metres: true, osm: c.osm, blurb, ...(inferred.length ? { parInferred: inferred } : {}), holes: rows });
    if (!treesMapped) console.log('   (no trees mapped: tree cover set to normal)');
  }
  const src = `// GENERATED by tools/osm-courses.mjs: do not edit by hand (run \`node tools/osm-courses.mjs build\`).
// Hole lengths, layouts and hazards are measured from OpenStreetMap data: the mapped centre line of each hole (length, bend), the bunkers, water and
// woods beside it. Map data © OpenStreetMap contributors, available under the Open Database Licence: https://www.openstreetmap.org/copyright
// Row: [name, par, metres (the mapped centre line), layout, bends toward (1 = left, -1 = right), water, bunkers, trees]; src/realcourses.js turns them into game courses.
export const OSM_DEFS = ${JSON.stringify(out, null, 1).replace(/\n\s{3,}\[/g, '\n   [').replace(/\n\s+\]\n\s+\}/g, '\n  ]\n }')};
`;
  writeFileSync(join(here, '..', 'src', 'osmcourses.js'), src);
  console.log('wrote src/osmcourses.js');
}

const cmd = process.argv[2];
if (import.meta.url === new URL(process.argv[1], 'file:///').href || process.argv[1]?.endsWith('osm-courses.mjs')) {
  if (cmd === 'scan') await scan();
  else if (cmd === 'build') await build();
  else console.log('usage: node tools/osm-courses.mjs scan | build');
}
void YARD;
