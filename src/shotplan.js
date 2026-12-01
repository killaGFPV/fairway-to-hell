import { previewShot, previewPutt } from './physics.js';

/**
 * Aim-by-distance planning: how far does each power go, and what power reaches a chosen distance?
 *
 * Distances come from simulating the real ball (wind, lie, slope, shot shape, armed powerups), not from a formula.
 * A table of distance-vs-power is built once per situation with a cheap integration, then inverted for any target by
 * interpolation. The answer is polished with one or two exact simulations, so the indicator is accurate to about a metre.
 *
 *   full shots: distance = carry (to the first bounce), like a yardage book
 *   putts:      distance = how far the ball rolls before it stops (breaks and slopes included; the cup is ignored)
 */
const POWERS_SHOT = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0];
const POWERS_PUTT = [0.04, 0.08, 0.12, 0.16, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0];

export class ShotPlanner {
  constructor() { this.key = ''; this.table = null; this.sims = 0; }

  /** Situation signature: the table is rebuilt only when one of these changes. */
  static keyOf(c) {
    const r = (v, k) => Math.round(v * k);
    return [c.club.id, c.shape, r(c.yaw, 400), r(c.from.x, 20), r(c.from.z, 20), r(c.from.y, 20),
      r(c.wind.x, 4), r(c.wind.z, 4), r(c.lie.power, 100), r(c.lie.spin, 100), r(c.lie.launchAdd, 10), c.mods?.boost ? 1 : 0].join('|');
  }

  /** One simulation: distance (m) reached with `power`. */
  distance(c, power, fast = false) {
    this.sims++;
    if (c.club.putter) return previewPutt(c.terrain, c.from, c.club, power, c.yaw, c.lie, { fast }).dist;
    const r = previewShot(c.terrain, c.wind, c.from, c.club, power, c.yaw, c.lie, c.mods, c.shape, { fast });
    return Math.hypot(r.landed.x - c.from.x, r.landed.z - c.from.z);
  }

  /** (Re)build the distance table if the situation changed. Returns true if it was rebuilt. */
  ensure(c) {
    const key = ShotPlanner.keyOf(c);
    if (key === this.key && this.table) return false;
    const powers = c.club.putter ? POWERS_PUTT : POWERS_SHOT;
    const rows = [{ p: 0, d: 0 }];
    let last = 0;
    for (const p of powers) { const d = Math.max(last, this.distance(c, p, true)); rows.push({ p, d }); last = d; }   // never decreasing
    this.table = rows; this.key = key;
    return true;
  }

  get maxDistance() { return this.table ? this.table[this.table.length - 1].d : 0; }

  /** Distance expected at `power` (interpolated; no simulation). */
  distanceFor(power) {
    const t = this.table;
    if (!t) return 0;
    if (power >= 1) return t[t.length - 1].d;
    for (let i = 1; i < t.length; i++) {
      if (power <= t[i].p) { const a = t[i - 1], b = t[i]; return a.d + (b.d - a.d) * ((power - a.p) / (b.p - a.p)); }
    }
    return t[t.length - 1].d;
  }

  /** Power needed for `target` metres, from the table alone. */
  powerFor(target) {
    const t = this.table;
    if (!t) return { power: 0, reachable: false };
    const max = t[t.length - 1];
    if (target >= max.d) return { power: 1, reachable: target <= max.d + 0.5 };
    for (let i = 1; i < t.length; i++) {
      if (target <= t[i].d) {
        const a = t[i - 1], b = t[i];
        const f = b.d > a.d ? (target - a.d) / (b.d - a.d) : 0;
        return { power: a.p + (b.p - a.p) * f, reachable: true };
      }
    }
    return { power: 1, reachable: true };
  }

  /**
   * Power for `target` metres. `exact` polishes the table answer with up to two accurate simulations
   * (secant steps on the local slope) so the displayed power really lands on the target.
   */
  solve(c, target, exact = false) {
    this.ensure(c);
    let { power, reachable } = this.powerFor(target);
    if (exact && reachable && power > 0.02 && power < 1) {
      // keep the best answer seen: on steep slopes distance-vs-power can be non-monotonic and a blind step could make it worse
      let best = { power, err: Infinity };
      for (let i = 0; i < 3; i++) {
        const d = this.distance(c, power, false);
        const err = target - d;
        if (Math.abs(err) < best.err) best = { power, err: Math.abs(err) };
        if (Math.abs(err) < 0.4) break;
        const dp = 0.02, slope = Math.max(1, (this.distanceFor(Math.min(1, power + dp)) - this.distanceFor(power)) / dp);
        const step = Math.max(-0.12, Math.min(0.12, err / slope));                     // never jump far
        power = Math.min(1, Math.max(0.02, power + step));
      }
      power = best.power;
    }
    return { power, reachable, max: this.maxDistance };
  }
}
