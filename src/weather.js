/**
 * Weather is the difficulty setting. The sky you pick on the title screen decides how hard the round fights back:
 *
 *              creatures        clubs last      powerup rewards
 *   Clear      none             (no bashing)    full          a relaxed round of golf
 *   Cloudy     as the course    full            full          the standard round
 *   Overcast   1.6x as often    75%             70%           hard
 *   Hellfire   2.4x as often    50%             40%           hellish: they swarm, clubs shatter, powerups are rare
 *
 * "As often" multiplies the course's creature density (the editor's Calm / Normal / Hellish) and the hole-by-hole pacing in difficulty.js. "Clubs last"
 * scales every club's durability (the number of creatures a club can hit before it breaks, physics.js CLUBS[].dur) and "powerup rewards" scales the
 * picks a hole earns (rewards.js). The ids are the sky presets' (sky.js), so choosing a sky chooses the difficulty.
 */
export const WEATHER = {
  clear: { label: 'Clear', tier: 'Relaxed', spawn: 0, wear: 1, rewards: 1 },
  cloudy: { label: 'Cloudy', tier: 'Normal', spawn: 1, wear: 1, rewards: 1 },
  overcast: { label: 'Overcast', tier: 'Hard', spawn: 1.6, wear: 0.75, rewards: 0.7 },
  hell: { label: 'Hellfire', tier: 'Hellish', spawn: 2.4, wear: 0.5, rewards: 0.4 },
};
export const WEATHER_IDS = Object.keys(WEATHER);
export const DEFAULT_WEATHER = 'cloudy';
export const cleanWeather = (w) => (Object.prototype.hasOwnProperty.call(WEATHER, w) ? w : DEFAULT_WEATHER);
export const weatherOf = (w) => WEATHER[cleanWeather(w)];

/** How many creature hits a club survives in this weather: its base durability scaled, never fewer than 3 (a club always gives some warning). */
export const clubLimit = (club, scale = 1) => (club.dur ? Math.max(3, Math.round(club.dur * scale)) : Infinity);

/** The picks a hole's reward is worth in this weather: the base picks scaled (rounded), never negative. The miniputt bonus is added after, unscaled. */
export const scaledPicks = (base, scale = 1) => Math.max(0, Math.round(base * scale));

/** One line for the title screen and the start of a round: "Hellfire · Hellish: creatures 2.4x as often, clubs last 50% as long, powerup rewards 40%". */
export function describeWeather(w) {
  const x = weatherOf(w), pct = (v) => `${Math.round(v * 100)}%`;
  if (x.spawn === 0) return `${x.label} · ${x.tier}: no creatures, just golf`;
  const parts = [x.spawn === 1 ? 'creatures as the course sets' : `creatures ${x.spawn}x as often`];
  parts.push(x.wear === 1 ? 'clubs last their full life' : `clubs last ${pct(x.wear)} as long`);
  parts.push(x.rewards === 1 ? 'full powerup rewards' : `powerup rewards ${pct(x.rewards)}`);
  return `${x.label} · ${x.tier}: ${parts.join(', ')}`;
}
