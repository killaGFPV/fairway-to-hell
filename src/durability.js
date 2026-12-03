import { CLUBS } from './physics.js';
import { clubLimit } from './weather.js';

/**
 * Club durability and availability.
 *
 * - Bashing creatures wears out the club in the golfer's hands: every creature struck costs one point of wear.
 *   A club that reaches its limit breaks and is gone for the rest of the round.
 * - The putter is the only unbreakable club, and it can only be used on the green. Off the green it cannot be
 *   selected or auto-picked, so its immunity never carries over to the rest of the bag.
 * - Safety net: the last working full-swing club can never break (it is "held together with tape" at 1 point of
 *   durability), otherwise a golfer with only a putter could never leave the fairway.
 */
export class ClubDurability {
  constructor() { this.scale = 1; this.reset(); }          // scale: how long clubs last in this weather (weather.js); set for each round, kept by reset()

  /** How many creature hits this club survives right now. */
  limit(club) { return clubLimit(club, this.scale); }

  reset() {
    this.wear = {};               // club id -> points of wear
    this.broken = new Set();      // club ids
    this.tapeWarned = false;
  }

  isBroken(i) { return this.broken.has(CLUBS[i].id); }

  /** Can club i be picked right now? Broken clubs never; the putter only on the green. */
  isUsable(i, onGreen) {
    const c = CLUBS[i];
    return !this.broken.has(c.id) && (!c.putter || !!onGreen);
  }

  workingFullClubs() { return CLUBS.filter((c) => !c.putter && !this.broken.has(c.id)).length; }

  /**
   * Closest usable club to index i: shorter clubs first (higher index, excluding the putter), then longer ones,
   * and the putter last, and only when the ball is on the green.
   */
  nearestAvailable(i, onGreen = false) {
    const last = CLUBS.length - 1;
    if (this.isUsable(i, onGreen)) return i;
    for (let j = Math.max(i + 1, 0); j < last; j++) if (this.isUsable(j, onGreen)) return j;
    for (let j = Math.min(i - 1, last - 1); j >= 0; j--) if (this.isUsable(j, onGreen)) return j;
    return this.isUsable(last, onGreen) ? last : Math.max(0, last - 1);
  }

  /** Next selectable club stepping in direction d (+1/-1) from i, or -1 if there is none that way. */
  step(i, d, onGreen) {
    for (let j = i + d; j >= 0 && j < CLUBS.length; j += d) if (this.isUsable(j, onGreen)) return j;
    return -1;
  }

  /**
   * Register `n` creature hits with `club`. Returns { event, left } where event is
   * 'none' | 'warn' (3 or fewer hits left) | 'break' | 'tape' (last full club, refuses to break).
   */
  hit(club, n = 1) {
    if (!club.dur || n <= 0) return { event: 'none', left: Infinity };
    const wear = (this.wear[club.id] || 0) + n, lim = this.limit(club);
    if (wear >= lim) {
      if (this.workingFullClubs() <= 1) {
        this.wear[club.id] = lim - 1;
        const first = !this.tapeWarned;
        this.tapeWarned = true;
        return { event: first ? 'tape' : 'none', left: 1 };
      }
      this.wear[club.id] = lim;
      this.broken.add(club.id);
      return { event: 'break', left: 0 };
    }
    this.wear[club.id] = wear;
    const left = lim - wear;
    return { event: left <= 3 ? 'warn' : 'none', left };
  }
}
