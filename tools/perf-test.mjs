import { PerfGovernor, PERF_LEVELS } from '../src/perf.js';
let fails = 0;
const check = (n, ok, x = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!ok) fails++; };

/** Simulate `seconds` of play. costAt(level, t) = GPU+CPU ms for a frame; refreshHz caps dt from below (vsync). */
function sim(name, costAt, { seconds = 240, refreshHz = 60, jitter = 0.6, start = 0 } = {}) {
  const changes = [];
  const gov = new PerfGovernor({ targetFps: 60, startLevel: start, onChange: (l, lv) => changes.push({ t: now / 1000, l }) });
  let now = 0, seed = 12345;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const vs = 1000 / refreshHz;
  const fpsLog = [];
  while (now < seconds * 1000) {
    const cost = costAt(gov.level, now / 1000) * (1 + (rnd() - 0.5) * 2 * (jitter / 16));
    const dt = Math.ceil(cost / vs - 1e-9) * vs;          // vsync: a frame that misses a refresh waits for the next one
    now += dt;
    gov.frame(dt, now);
    fpsLog.push({ t: now / 1000, fps: 1000 / dt, level: gov.level });
  }
  const tail = fpsLog.filter((f) => f.t > seconds * 0.5);
  const avg = tail.reduce((a, f) => a + f.fps, 0) / tail.length;
  const below55 = tail.filter((f) => f.fps < 55).length / tail.length;
  console.log(`  ${name}: ends at level ${gov.level} (${PERF_LEVELS[gov.level].name}), ${changes.length} changes, steady-state avg ${avg.toFixed(1)} fps, ${(below55 * 100).toFixed(1)}% of frames < 55 fps`);
  return { gov, changes, avg, below55, fpsLog };
}

console.log('Heavy machine on a 60 Hz display (Full = 26 ms, each step saves a bit; level 4 reaches 16.2 ms):');
const heavy = [26, 22, 19, 17.8, 16.2, 12.5, 10.5, 8.5];
let r = sim('heavy 60Hz', (lv) => heavy[lv]);
check('settles on the cheapest level that RELIABLY holds 60 (level 4 is marginal at 16.2 ms, so 4 or 5)', r.gov.level === 4 || r.gov.level === 5);
check('steady state is ~60 fps', r.avg > 57);
check('no wild oscillation (<= 14 changes in 4 min incl. backed-off probes)', r.changes.length <= 14, `${r.changes.length}`);

console.log('Light machine (Full = 9 ms):');
r = sim('light 60Hz', () => 9);
check('stays at Full quality', r.gov.level === 0 && r.changes.length === 0);

console.log('Borderline machine (Full = 17.5 ms, level 1 = 15 ms):');
r = sim('borderline', (lv) => [17.5, 15, 13, 12, 11, 9, 8, 7][lv]);
check('drops one level and holds 60', r.gov.level >= 1 && r.avg > 57, `level ${r.gov.level}`);

console.log('Scene gets heavier mid-run (a tree-dense hole starts at t=100 s: +7 ms):');
r = sim('scene change', (lv, t) => 14 + (t > 100 ? 7 : 0) - lv * 1.8);
check('recovers 60 fps after the load jump', r.avg > 57);

console.log('Fast 144 Hz display, heavy scene:');
r = sim('heavy 144Hz', (lv) => heavy[lv], { refreshHz: 144 });
check('reaches >= 57 fps without over-degrading (vsync steps are 6.9 ms at 144 Hz)', r.avg > 57 && r.gov.level <= 6, 'level ' + r.gov.level);

console.log('Hopeless machine (Full = 60 ms):');
r = sim('hopeless', (lv) => 60 - lv * 4);
check('walks all the way down to the lightest level and stays there', r.gov.level === PERF_LEVELS.length - 1);

console.log('Preset floor respected (minLevel 2 can never go lighter than... heavier-than-2 only allowed downward):');
const g = new PerfGovernor({ startLevel: 4, minLevel: 3 });
let n = 0; let t = 0;
for (let i = 0; i < 6000; i++) { t += 9; g.frame(9, t); }
check('never probes above minLevel', g.level >= 3, `level ${g.level}`);
console.log(fails ? `\n${fails} FAILED` : '\nall governor checks passed');
process.exit(fails ? 1 : 0);
