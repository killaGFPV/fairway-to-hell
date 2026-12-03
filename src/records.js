import { sanitizeCourse, cleanText } from './courses.js';
import { DEFAULT_WEATHER, cleanWeather, weatherOf } from './weather.js';

/**
 * Records and leaderboards. A finished round on a fixed course (a real course, a saved or shared one: never a random course, whose holes
 * change every round) becomes a record: total strokes, strokes on each hole, powerups used, points and time. For every course there is one
 * leaderboard per measure, and the best of each belongs to somebody:
 *   strokes   fewest total strokes            points   most points
 *   time      fastest round                   powerups fewest powerups used
 *   holes     the fewest strokes ever on each hole
 * A player appears once on each board, with their best round for that measure (not necessarily the same round on every board).
 * The same logic runs in the browser (this device's book) and on the server (the online boards); nothing here touches the page.
 */
export const BOARDS = [
  { id: 'strokes', label: 'Fewest strokes', short: 'Strokes', order: [['strokes', 1], ['points', -1], ['time', 1]] },
  { id: 'points', label: 'Most points', short: 'Points', order: [['points', -1], ['strokes', 1], ['time', 1]] },
  { id: 'time', label: 'Fastest round', short: 'Time', order: [['time', 1], ['strokes', 1], ['points', -1]] },
  { id: 'powerups', label: 'Fewest powerups used', short: 'Powerups', order: [['powerups', 1], ['strokes', 1], ['time', 1]] },
];
export const BOARD_IDS = BOARDS.map((b) => b.id);
const MAX_PLAYERS = 1000;          // per course; the least recently active are dropped beyond this

const pad = (n) => String(n).padStart(2, '0');
export function fmtTime(sec) {
  const s = Math.round(sec), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}
export const fmtToPar = (strokes, par) => { const d = strokes - par; return d === 0 ? 'E' : d > 0 ? `+${d}` : String(d); };

// ---- identity ---------------------------------------------------------------------------------------
const fnv = (s) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h >>> 0; };
/**
 * The leaderboard a course belongs to: eight hex digits of a hash of everything that affects play (each hole's par, layout, length, seed and
 * hazards, the wind setting, the green and fairway speeds and the creature density). Names do not count, so renaming a course keeps its records, while changing a hole (or
 * the creature density) in the editor makes it a different course with its own, empty boards.
 */
export function courseKey(course, weather = DEFAULT_WEATHER) {
  const c = sanitizeCourse(course);
  weather = cleanWeather(weather);
  const holes = c.holes.map((h) => [h.par, h.kind, h.side, h.length, h.seed, h.lava, h.bunkers, h.trees, c.windMode === 'custom' ? h.wind : 0]);
  const s = JSON.stringify([c.enemyRate, c.windMode, c.greens, c.fairways, holes]) + (weather === DEFAULT_WEATHER ? '' : '|' + weather);      // (Cloudy, the standard round, hashes as it did before weather was a difficulty)
  return fnv(s).toString(16).padStart(8, '0');
}
export const courseInfo = (course, weather = DEFAULT_WEATHER) => { const c = sanitizeCourse(course); weather = cleanWeather(weather); return { key: courseKey(c, weather), name: weather === DEFAULT_WEATHER ? c.name : `${c.name} · ${weatherOf(weather).label}`, holes: c.holes.length, par: c.holes.reduce((a, h) => a + h.par, 0) }; };

// ---- a record ---------------------------------------------------------------------------------------
const int = (v, lo, hi, what) => { const n = Number(v); if (!Number.isInteger(n) || n < lo || n > hi) throw new Error(`Invalid ${what}`); return n; };

/** Validate and normalise a record from anywhere (a player's browser, the network). Throws on anything implausible. */
export function cleanRecord(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object') throw new Error('Invalid record');
  const per = Array.isArray(raw.perHole) ? raw.perHole : null;
  if (!per || per.length < 1 || per.length > 18) throw new Error('Invalid hole scores');
  const perHole = per.map((n) => int(n, 1, 40, 'hole score'));
  const strokes = perHole.reduce((a, b) => a + b, 0);
  if (raw.strokes !== undefined && Number(raw.strokes) !== strokes) throw new Error('Strokes do not add up');
  const time = Math.round(Number(raw.time) * 10) / 10;
  if (!(time >= 4 * perHole.length) || time > 6 * 3600) throw new Error('Implausible time');
  const par = int(raw.par, 3 * perHole.length, 5 * perHole.length, 'par');
  return {
    name: cleanText(raw.name, 16) || 'Anonymous',
    perHole, strokes, par, time,
    points: int(raw.points, 0, 200000, 'points'),
    powerups: int(raw.powerups ?? 0, 0, 300, 'powerups'),
    kills: int(raw.kills ?? 0, 0, 3000, 'kills'),
    at: Math.min(now, Math.max(0, Math.floor(Number(raw.at) || now))),
  };
}

// ---- boards -----------------------------------------------------------------------------------------
export function cmp(a, b, order) {
  for (const [f, dir] of order) if (a[f] !== b[f]) return (a[f] - b[f]) * dir;
  return 0;
}
const boardOf = (id) => BOARDS.find((b) => b.id === id);

export function newCourseRecords(info, now = Date.now()) {
  return { key: info.key, name: cleanText(info.name, 40) || 'Course', holes: info.holes, par: info.par, updated: now, runs: 0, players: {}, holeBest: [] };
}

/** Add a (clean) record to a course's records. Returns what it achieved: which boards it improved for the player, ranks, and any new hole bests. */
export function addRun(cr, rec, now = Date.now()) {
  const id = rec.name.toLowerCase();
  const p = cr.players[id] || (cr.players[id] = { name: rec.name, rounds: 0, last: 0, best: {} });
  p.name = rec.name; p.rounds++; p.last = now;
  cr.runs++; cr.updated = now;
  const improved = [];
  for (const b of BOARDS) {
    const cur = p.best[b.id];
    if (!cur || cmp(rec, cur, b.order) < 0) { p.best[b.id] = rec; improved.push(b.id); }
  }
  const holes = [];
  rec.perHole.forEach((s, i) => {
    const h = cr.holeBest[i];
    if (!h || s < h.strokes) { cr.holeBest[i] = { strokes: s, name: rec.name, at: rec.at }; holes.push(i); }
  });
  const ids = Object.keys(cr.players);
  if (ids.length > MAX_PLAYERS) for (const old of ids.sort((a, b) => cr.players[a].last - cr.players[b].last).slice(0, ids.length - MAX_PLAYERS)) delete cr.players[old];
  const ranks = {};
  for (const b of BOARDS) ranks[b.id] = rankOf(cr, b.id, id);
  return { improved, holes, ranks };
}

function sortedBoard(cr, boardId) {
  const b = boardOf(boardId);
  return Object.entries(cr.players).filter(([, p]) => p.best[boardId]).sort((x, y) => cmp(x[1].best[boardId], y[1].best[boardId], b.order) || x[0].localeCompare(y[0]));
}
/** 1-based rank of a player on a board, and how many are on it. */
export function rankOf(cr, boardId, playerId) {
  const list = sortedBoard(cr, boardId);
  const i = list.findIndex(([id]) => id === playerId);
  return { rank: i + 1, of: list.length };
}
/** The top of a board: [{ rank, name, strokes, points, time, powerups, rounds, at }]. */
export function leaderboard(cr, boardId, limit = 10) {
  return sortedBoard(cr, boardId).slice(0, limit).map(([, p], i) => {
    const r = p.best[boardId];
    return { rank: i + 1, name: p.name, strokes: r.strokes, par: r.par, points: r.points, time: r.time, powerups: r.powerups, rounds: p.rounds, at: r.at };
  });
}
/** Everything a leaderboard screen needs about one course. */
export function viewOf(cr, limit = 10) {
  const boards = {};
  for (const b of BOARDS) boards[b.id] = leaderboard(cr, b.id, limit);
  return { course: { key: cr.key, name: cr.name, holes: cr.holes, par: cr.par, runs: cr.runs, players: Object.keys(cr.players).length }, boards, holeBest: cr.holeBest.map((h) => h || null) };
}
/** The holder of each board, for course lists: { strokes: { name, strokes, ... }, ... } */
export function leadersOf(cr) {
  const out = {};
  for (const b of BOARDS) out[b.id] = leaderboard(cr, b.id, 1)[0] || null;
  return out;
}

// ---- this device's book -----------------------------------------------------------------------------
/** The records of this browser, kept in localStorage (or any object with getItem/setItem, for tests). Same structure as the server's. */
export class RecordBook {
  constructor(storage = typeof localStorage !== 'undefined' ? localStorage : null, key = 'fth_records') {
    this.storage = storage; this.key = key;
    this.mem = null;
  }
  load() {
    if (this.mem) return this.mem;
    let all = {};
    try { all = JSON.parse(this.storage?.getItem(this.key) || '{}') || {}; } catch { all = {}; }
    return (this.mem = all);
  }
  save() { try { this.storage?.setItem(this.key, JSON.stringify(this.load())); } catch { /* storage full or unavailable: the round still counts for this session */ } }
  get(key) { return this.load()[key] || null; }
  /** Courses with records on this device, most recently played first. */
  courses() { return Object.values(this.load()).sort((a, b) => b.updated - a.updated); }
  add(info, rec, now = Date.now()) {
    const all = this.load();
    const cr = all[info.key] || (all[info.key] = newCourseRecords(info, now));
    const out = addRun(cr, rec, now);
    this.save();
    return out;
  }
}
