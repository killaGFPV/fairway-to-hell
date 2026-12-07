/**
 * Frame-rate governor: keeps the game near its target fps by shedding the costs that are cheapest to lose first,
 * and winning them back (with probing + backoff) when there is headroom.
 *
 * Levels are cumulative; each row only lists what changes at that level.
 *   shadowEvery  – render the sun shadow map every N frames (2 = 30 Hz at 60 fps; shadows barely notice)
 *   prCap        – cap on render pixel ratio (resolution scale)
 *   msaa         – multisample count of the HDR render target
 *   lodScale     – scales terrain LOD distances (smaller = coarser terrain sooner)
 *   cullScale    – scales the draw distance
 *   shadowScale  – scales the shadow map resolution
 *   relief       – false drops the 2 cm ground relief (the ray walk in the terrain shader)
 */
export const PERF_LEVELS = [
  { name: 'Full', shadowEvery: 1, prCap: 99, msaa: 4, lodScale: 1.0, cullScale: 1.0, shadowScale: 1 },
  { name: 'Shadows 30 Hz', shadowEvery: 2, prCap: 99, msaa: 4, lodScale: 1.0, cullScale: 1.0, shadowScale: 1 },
  { name: 'Res 1.25', shadowEvery: 2, prCap: 1.25, msaa: 4, lodScale: 1.0, cullScale: 1.0, shadowScale: 1 },
  { name: 'MSAA x2', shadowEvery: 2, prCap: 1.25, msaa: 2, lodScale: 1.0, cullScale: 1.0, shadowScale: 1 },
  { name: 'Tighter LOD', shadowEvery: 2, prCap: 1.25, msaa: 2, lodScale: 0.72, cullScale: 0.85, shadowScale: 1, charLod: 1 },
  { name: 'Res 1.0', shadowEvery: 3, prCap: 1.0, msaa: 2, lodScale: 0.72, cullScale: 0.85, shadowScale: 0.5, charLod: 1 },
  { name: 'No MSAA', shadowEvery: 3, prCap: 1.0, msaa: 0, lodScale: 0.55, cullScale: 0.7, shadowScale: 0.5, charLod: 2, relief: false },
  { name: 'Res 0.8', shadowEvery: 4, prCap: 0.8, msaa: 0, lodScale: 0.5, cullScale: 0.6, shadowScale: 0.5, charLod: 2, relief: false },
];

export class PerfGovernor {
  /**
   * @param {object} o { targetFps, onChange(levelIndex, level), startLevel, minLevel }
   */
  constructor({ targetFps = 60, onChange = () => {}, startLevel = 0, minLevel = 0 } = {}) {
    this.target = targetFps;
    this.onChange = onChange;
    this.level = startLevel;
    this.minLevel = minLevel;              // never go lighter than this (e.g. the preset's own starting point)
    this.maxLevel = PERF_LEVELS.length - 1;
    this.window = [];                      // recent frame times (ms)
    this.windowMs = 0;
    this.lastChange = -1e9;
    this.goodSince = null;                 // when the current run of "good" frames began (for upgrade probes)
    this.probeAt = null;                   // time of the last upgrade probe
    this.blockedUntil = {};                // level -> time before which we won't try it again
    this.failures = {};                    // level -> consecutive failed probes (exponential backoff)
    this.enabled = true;
  }

  get current() { return PERF_LEVELS[this.level]; }

  reset(now = 0) {
    this.window.length = 0; this.windowMs = 0; this.goodSince = null; this.probeAt = null; this.lastChange = now;
  }

  /** Feed one frame. dtMs = frame time; now = timestamp in ms. Returns true if the level changed. */
  frame(dtMs, now) {
    if (!this.enabled || dtMs > 250) return false;           // ignore tab-switch / load hitches
    this.window.push(dtMs); this.windowMs += dtMs;
    while (this.windowMs > 1800 && this.window.length > 20) this.windowMs -= this.window.shift();
    if (this.window.length < 20 || this.windowMs < 1000) return false;     // needs ~1 s of evidence, even at very low fps
    if (now - this.lastChange < 2500) return false;           // let a change settle before judging it

    const avgMs = this.windowMs / this.window.length;
    const fps = 1000 / avgMs;
    const sorted = this.window.slice().sort((a, b) => a - b);
    const p95 = sorted[Math.floor(sorted.length * 0.95)];
    const bad = fps < this.target * 0.96 || p95 > 1000 / (this.target * 0.6);
    const good = fps >= this.target * 0.985 && p95 <= 1000 / (this.target * 0.82);

    if (bad && this.level < this.maxLevel) {
      // a failed probe means the level we just tried is too heavy: back off exponentially before trying it again
      if (this.probeAt !== null && now - this.probeAt < 6000) {
        const heavier = this.level;                           // the level we probed
        this.failures[heavier] = (this.failures[heavier] || 0) + 1;
        this.blockedUntil[heavier] = now + 60000 * 2 ** Math.min(4, this.failures[heavier] - 1);
      }
      return this._set(this.level + 1, now);
    }
    if (good) {
      if (this.goodSince === null) this.goodSince = now;
      const target = this.level - 1;
      if (now - this.goodSince > 12000 && target >= this.minLevel && (this.blockedUntil[target] || 0) < now) {
        this.probeAt = now;
        return this._set(target, now);
      }
    } else this.goodSince = null;
    if (this.probeAt !== null && now - this.probeAt > 8000) { this.probeAt = null; this.failures[this.level] = 0; }
    return false;
  }

  _set(level, now) {
    if (level === this.level) return false;
    this.level = level;
    this.lastChange = now; this.goodSince = null;
    this.window.length = 0; this.windowMs = 0;
    this.onChange(level, PERF_LEVELS[level]);
    return true;
  }
}
