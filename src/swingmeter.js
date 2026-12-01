import { clamp } from './util.js';

/**
 * The accuracy ("third click") phase of a swing.
 *
 * After power is locked the marker falls toward the white impact line and carries on past it. Where you click decides
 * the shot's shape, in real time:
 *     marker still above the line (clicked EARLY)  -> hook,  more the earlier you click
 *     marker on the line (inside the centre band)  -> straight
 *     marker already past the line (clicked LATE)  -> slice, more the later you click
 * Both sides are a wide, readable range, and the marker slows down inside it so you can place it on purpose.
 */
export const LATE = 0.30;    // how far past the line the marker travels before the swing fires on its own (was 0.16)
export const ZONE = 0.05;    // half-width of the dead-centre "straight" band (was 0.035)
export const SLOW = 0.78;    // marker speed inside the shaping window, relative to its normal speed

const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/** Marker speed (meter units / s) at `value`: eases down inside the shaping window so the window lasts longer. */
export function markerSpeed(value, base) {
  const k = smooth(LATE * 0.9, LATE * 1.6, Math.abs(value));      // 0 inside the window, 1 well outside it
  return base * (SLOW + (1 - SLOW) * k);
}

/**
 * Shot error for a marker position. -1 = full hook, 0 = straight, +1 = full slice (slightly beyond +1 only for the
 * very end of the window, a genuine mis-hit). Linear from the edge of the centre band to the end of the range.
 * `power` limits the early (hook) side: the marker can't start above the power you locked, so a soft chip's range
 * is scaled to fit and you can still reach a full hook.
 */
export function markerError(value, power = 1) {
  const a = Math.abs(value);
  if (a <= ZONE) return 0;
  if (value > 0) {
    const range = Math.max(ZONE + 0.06, Math.min(LATE, power));
    return -clamp((a - ZONE) / (range - ZONE), 0, 1);
  }
  const f = clamp((a - ZONE) / (LATE - ZONE), 0, 1);
  return f * (1 + 0.15 * smooth(0.9, 1.0, f));
}

/** Human-readable shaping label for the live meter readout. */
export function shapeLabel(err) {
  const a = Math.abs(err);
  if (a < 0.02) return { text: 'STRAIGHT', cls: 'straight', pct: 0 };
  const pct = Math.round(Math.min(1, a) * 100);
  return err < 0 ? { text: `HOOK ${pct}%`, cls: 'hook', pct } : { text: `SLICE ${pct}%${a > 1.02 ? ' — MIS-HIT' : ''}`, cls: 'slice', pct };
}
