import { clamp, lerp } from './util.js';

/**
 * Enemy pressure over a round. One number, difficulty 0..1, driven by the hole number on an 18-hole scale:
 * hole 1 is the gentlest, hole 18 is maximum pressure. (A 9-hole round therefore ends at about half difficulty.)
 *
 * What it controls:
 *   - how often creatures spawn      (about one every 24 s on hole 1 down to one every 6 s on hole 18)
 *   - how many can be alive at once  (2 .. 18)
 *   - how long before the first one  (26 s .. 9 s into a hole)
 *   - which creature types appear    (see ENEMY_TYPES[*].minDiff)
 * `rate` is the course's creature-density setting (Calm 0.5 / Normal 1 / Hellish 1.6).
 */
export const FULL_DIFFICULTY_HOLE = 18;
export const MAX_ALIVE = 30;            // never more at once, however high the density (frame rate, and fairness)

/** holeIndex is 0-based: 0 -> hole 1, 17 -> hole 18. */
export function difficultyFor(holeIndex) {
  return clamp(holeIndex / (FULL_DIFFICULTY_HOLE - 1), 0, 1);
}

export function spawnParams(d, rate = 1) {
  const r = Math.max(0.1, rate);
  return {
    interval: Math.max(1.8, lerp(24, 6.2, d) / r),          // average seconds between spawns (randomised +/- jitter), never faster than one every 1.8 s
    jitter: 0.35,
    maxAlive: Math.min(MAX_ALIVE, Math.max(1, Math.round(lerp(2, 18, d) * r))),
    firstDelay: lerp(26, 9, d) / r,
  };
}
