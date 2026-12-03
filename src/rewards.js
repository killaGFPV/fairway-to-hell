import { scaledPicks } from './weather.js';

/**
 * Powerup rewards for how a hole is scored. Each reward is "pick one of three random powerups", repeated `picks` times.
 *
 *                          normal   miniputt accepted
 *   double bogey or worse     0            0
 *   bogey                     0            1
 *   par                       1            2
 *   birdie                    2            3
 *   eagle                     3            4
 *   albatross                 4            5
 *   hole in one               5          ALL powerups
 *
 * Accepting the miniputt challenge (obstacles on the green) is what earns the bonus: +1 on every tier from bogey up,
 * and a hole in one becomes every powerup. Double bogey and worse never earns anything.
 * Harder weather (weather.js) scales the base picks down: Overcast x0.7, Hellfire x0.4 (rounded), so a Hellfire par earns nothing.
 * A hole in one always wins over the "under par" tier it would otherwise count as (a par-3 ace is only -2).
 *
 * @returns {{ kind: string, label: string, all: boolean, picks: number, bonus: boolean }}
 */
export function scoreReward(strokes, par, miniputtAccepted = false, scale = 1) {
  const acc = !!miniputtAccepted;
  const diff = strokes - par;
  let kind, label, base;
  if (strokes === 1) { kind = 'ace'; label = 'Hole in one'; base = 5; }
  else if (diff <= -3) { kind = 'albatross'; label = 'Albatross'; base = 4; }
  else if (diff === -2) { kind = 'eagle'; label = 'Eagle'; base = 3; }
  else if (diff === -1) { kind = 'birdie'; label = 'Birdie'; base = 2; }
  else if (diff === 0) { kind = 'par'; label = 'Par'; base = 1; }
  else if (diff === 1) { kind = 'bogey'; label = 'Bogey'; base = 0; }
  else { kind = 'double'; label = 'Double bogey or worse'; base = 0; }

  if (kind === 'ace' && acc) return { kind, label, all: true, picks: 0, bonus: true };
  const bonus = acc && kind !== 'double';                    // double bogey or worse is never rewarded
  return { kind, label, all: false, picks: scaledPicks(base, scale) + (bonus ? 1 : 0), bonus };            // (the weather scales the base picks; the miniputt bonus stays)
}

/** Short human text for the hole-out banner. */
export function rewardText(r) {
  if (r.all) return 'ALL powerups';
  if (r.picks <= 0) return '';
  return `${r.picks} powerup${r.picks > 1 ? 's' : ''}${r.bonus ? ' (incl. miniputt bonus)' : ''}`;
}
