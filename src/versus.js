/**
 * Multiplayer rules: stroke play and match play, as pure functions of "who scored what on which hole".
 * The game client and the relay server both run this, so every screen shows the same standings.
 *
 *   stroke play  every player plays every hole at their own pace; lowest total (relative to par) wins
 *   match play   two players; the lower score wins each hole, ties halve it; the match ends as soon as one player
 *                is up by more holes than remain ("3&2"), or after the last hole
 */
export const MODES = {
  stroke: { id: 'stroke', label: 'Stroke Play', blurb: 'Everyone plays every hole at their own pace. Lowest total wins.', min: 1, max: 8 },
  match: { id: 'match', label: 'Match Play', blurb: 'Head to head, hole by hole. Win more holes than you lose. Watch your rival swing in a side-view window.', min: 2, max: 2 },
};

export const PLAYER_COLORS = ['#ffc15a', '#7ab8ff', '#ff7a7a', '#7dff9a', '#d79aff', '#ffa0e0', '#9ad7ff', '#ffd9a0'];

const sign = (n) => (n > 0 ? 1 : n < 0 ? -1 : 0);
export const fmtToPar = (n) => (n === 0 ? 'E' : n > 0 ? `+${n}` : String(n));

export class Scoreboard {
  /** pars: par of each hole in the course. players: [{id, name}] in seat order (match play: seat 0 vs seat 1). */
  constructor({ mode, pars, players }) {
    this.mode = mode === 'match' ? 'match' : 'stroke';
    this.pars = pars.slice();
    this.players = players.map((p) => ({ id: p.id, name: p.name }));
    this.results = new Map(this.players.map((p) => [p.id, []]));
    this.left = new Set();
  }

  get holes() { return this.pars.length; }
  nameOf(id) { return this.players.find((p) => p.id === id)?.name ?? '?'; }
  has(id) { return this.results.has(id); }

  /** Record a finished hole. Holes must arrive in order; repeats are ignored (so a replayed message is harmless). */
  record(id, hole, strokes) {
    const r = this.results.get(id);
    if (!r || !Number.isInteger(hole) || hole !== r.length || hole >= this.holes) return false;
    if (!Number.isInteger(strokes) || strokes < 1 || strokes > 99) return false;
    r.push(strokes);
    return true;
  }

  /** The player disconnected or quit: they stay on the board but no longer hold anyone up. */
  leave(id) { if (this.results.has(id)) this.left.add(id); }

  holesDone(id) { return this.results.get(id)?.length ?? 0; }
  total(id) { return (this.results.get(id) || []).reduce((a, b) => a + b, 0); }
  toPar(id) { return (this.results.get(id) || []).reduce((a, s, i) => a + s - this.pars[i], 0); }
  parThru(id) { return this.pars.slice(0, this.holesDone(id)).reduce((a, b) => a + b, 0); }
  completed(id) { return this.holesDone(id) >= this.holes; }

  // ---- stroke play ---------------------------------------------------------------------------
  /** Leaderboard rows, best first. Players who left before finishing are listed last (DNF). */
  standings() {
    const rows = this.players.map((p) => ({
      id: p.id, name: p.name, thru: this.holesDone(p.id), total: this.total(p.id), toPar: this.toPar(p.id),
      done: this.completed(p.id), left: this.left.has(p.id), dnf: this.left.has(p.id) && !this.completed(p.id),
    }));
    rows.sort((a, b) =>
      (a.dnf - b.dnf) || (a.toPar - b.toPar) || (b.thru - a.thru) || (a.total - b.total));
    let rank = 0;
    rows.forEach((r, i) => {
      const prev = rows[i - 1];
      const tie = prev && !r.dnf && !prev.dnf && prev.toPar === r.toPar && prev.thru === r.thru;
      if (!tie) rank = i + 1;
      r.rank = r.dnf ? null : rank;
      r.tied = !r.dnf && rows.some((o) => o !== r && !o.dnf && o.toPar === r.toPar && o.thru === r.thru);
    });
    return rows;
  }

  // ---- match play ----------------------------------------------------------------------------
  /**
   * Hole-by-hole match state between seat 0 (a) and seat 1 (b). `lead` is from a's point of view.
   * results[h] is +1 (a won the hole), -1 (b won), 0 (halved).
   */
  matchState() {
    const [A, B] = this.players;
    const ra = this.results.get(A.id), rb = this.results.get(B.id);
    const holeResults = [];
    let lead = 0;
    let over = false, decidedAt = null;
    for (let h = 0; h < Math.min(ra.length, rb.length); h++) {
      const r = sign(rb[h] - ra[h]);
      holeResults.push(r);
      if (over) continue;
      lead += r;
      const remaining = this.holes - (h + 1);
      if (Math.abs(lead) > remaining || remaining === 0) { over = true; decidedAt = h; }
    }
    const played = holeResults.length;
    let remaining = this.holes - (decidedAt !== null ? decidedAt + 1 : played);
    let forfeit = null;
    if (!over) {
      const aLeft = this.left.has(A.id), bLeft = this.left.has(B.id);
      if (aLeft || bLeft) { over = true; forfeit = aLeft && bLeft ? 'both' : aLeft ? A.id : B.id; }
    }
    const dormie = !over && lead !== 0 && Math.abs(lead) === remaining;
    let winner = null, resultText = '';
    if (over) {
      if (forfeit && forfeit !== 'both') { winner = forfeit === A.id ? B.id : A.id; resultText = 'by forfeit'; }
      else if (forfeit === 'both') resultText = 'abandoned';
      else if (lead === 0) resultText = 'Halved';
      else { winner = lead > 0 ? A.id : B.id; resultText = remaining > 0 ? `${Math.abs(lead)}&${remaining}` : `${Math.abs(lead)} UP`; }
    }
    return { a: A.id, b: B.id, holeResults, lead, played, remaining, over, dormie, winner, forfeit, resultText };
  }

  /** The match as `me` sees it: "2 UP", "1 DOWN", "ALL SQUARE", with dormie noted. */
  matchView(me) {
    const m = this.matchState();
    const mine = me === m.a ? m.lead : -m.lead;
    const text = m.over
      ? (m.winner === null ? (m.forfeit ? 'MATCH ABANDONED' : 'MATCH HALVED') : m.winner === me ? `YOU WIN ${m.resultText}` : `YOU LOSE ${m.resultText}`)
      : mine === 0 ? 'ALL SQUARE' : `${Math.abs(mine)} ${mine > 0 ? 'UP' : 'DOWN'}${m.dormie ? ' · DORMIE' : ''}`;
    return { ...m, mine, text, youWon: m.over ? (m.winner === null ? null : m.winner === me) : null };
  }

  /** Result of one hole for `me`: 'win' | 'loss' | 'halved' | null (the rival hasn't finished it yet). */
  holeOutcome(me, hole) {
    const m = this.matchState();
    if (hole >= m.holeResults.length) return null;
    const r = me === m.a ? m.holeResults[hole] : -m.holeResults[hole];
    return r > 0 ? 'win' : r < 0 ? 'loss' : 'halved';
  }

  // ---- either mode ---------------------------------------------------------------------------
  /** True when nothing more needs to be played. */
  finished() {
    if (this.mode === 'match') return this.matchState().over;
    return this.players.every((p) => this.completed(p.id) || this.left.has(p.id));
  }

  /** Everyone still in the game has finished `hole` (match play waits for this before moving on). */
  allDone(hole) { return this.players.every((p) => this.left.has(p.id) || this.holesDone(p.id) > hole); }
  /** Players who are still playing but haven't finished `hole`. */
  waitingOn(hole) { return this.players.filter((p) => !this.left.has(p.id) && this.holesDone(p.id) <= hole); }

  /** Plain-data snapshot (for sending or storing). */
  toJSON() { return { mode: this.mode, pars: this.pars, players: this.players, results: Object.fromEntries(this.results), left: [...this.left] }; }
  static fromJSON(j) {
    const sb = new Scoreboard({ mode: j.mode, pars: j.pars, players: j.players });
    for (const [id, arr] of Object.entries(j.results || {})) if (sb.results.has(id)) sb.results.set(id, arr.slice());
    for (const id of j.left || []) sb.leave(id);
    return sb;
  }
}
