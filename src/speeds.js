/**
 * Green and fairway speeds: a property of each course (like its wind), from a slow, soft club course to a fast, firm championship one.
 *
 *   greens     how fast the greens are, in "game Stimp" feet (a bigger number is faster; 7.8 is the default). The ball's rolling resistance on a
 *              green is GREEN_K / greens, the same relation as the real Stimpmeter (a ball that leaves the ramp at 1.83 m/s rolls 0.17 / resistance
 *              metres) but on a scale that is slower than the real one: the game's default is about 28% slower than the greens it had before
 *              courses had speeds (those were a real 10 on the Stimpmeter, which plays too fast on a screen).
 *   fairways   firmness 0 (soft, lush: the ball stops quickly and bounces little) to 1 (baked, links-firm: it bounces and runs on). 0.5 is the default.
 *
 * Real courses carry a speed from their real counterpart (see realcourses.js); a random course gets random speeds each round.
 */
export const SPEED_DEFAULTS = { greens: 7.8, fairways: 0.5 };
export const GREENS_RANGE = [5.5, 10.5];
const GREEN_K = 0.56;

export const greenRoll = (greens) => GREEN_K / greens;            // rolling resistance of the green (its deceleration is this x g)
export const fairwayRoll = (firm) => 0.6 - 0.18 * firm;           // 0.60 soft ... 0.42 baked (the fairway used to be 0.45 throughout)
export const fairwayBounce = (firm) => 0.42 + 0.16 * firm;        // restitution: soft turf kills the bounce
export const FRINGE_PER_GREEN = 5.4;                              // the fringe resists this many times as much as the green

const num = (v, d) => (Number.isFinite(+v) && v !== null && v !== '' ? +v : d);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** The two speeds of a course (or any object carrying them), valid and rounded: greens to 0.1, fairways to 0.05. A course without them gets the defaults. */
export function cleanSpeeds(c) {
  return {
    greens: Math.round(clamp(num(c?.greens, SPEED_DEFAULTS.greens), GREENS_RANGE[0], GREENS_RANGE[1]) * 10) / 10,
    fairways: Math.round(clamp(num(c?.fairways, SPEED_DEFAULTS.fairways), 0, 1) * 20) / 20,
  };
}

/** Random speeds for a random course, drawn from `rng` (a function returning 0..1): greens 6.5 to 9.5, fairways soft to baked. */
export function randomSpeeds(rng) {
  return cleanSpeeds({ greens: 6.5 + rng() * 3, fairways: 0.15 + rng() * 0.75 });
}

export const greensWord = (g) => (g < 6.9 ? 'slow' : g < 7.9 ? 'medium' : g < 8.7 ? 'quick' : 'fast');
export const fairwaysWord = (f) => (f < 0.3 ? 'soft' : f < 0.6 ? 'medium' : f < 0.8 ? 'firm' : 'baked');

/** "greens quick (8.1) · fairways firm" */
export function speedText(c) {
  const s = cleanSpeeds(c);
  return `greens ${greensWord(s.greens)} (${s.greens.toFixed(1)}) · fairways ${fairwaysWord(s.fairways)}`;
}

/** How far a ball rolls on flat ground from a Stimpmeter release (1.83 m/s) with this rolling resistance, in metres. */
export const stimpRoll = (roll) => (1.83 * 1.83) / (2 * roll * 9.81);
