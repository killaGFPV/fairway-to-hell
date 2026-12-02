// Runs the REAL swing-related methods from src/main.js against stubs (main.js itself can't load in Node: it needs WebGL).
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { CLUBS } from '../src/physics.js';
import { LATE as REAL_LATE, ZONE as REAL_ZONE, markerSpeed, markerError, shapeLabel } from '../src/swingmeter.js';

const src = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
function extract(name) {
  const m = new RegExp(`\\n  ${name}\\(([^)]*)\\) \\{`).exec(src);
  if (!m) throw new Error('method not found: ' + name);
  let i = m.index + m[0].length, depth = 1;
  while (depth > 0 && i < src.length) { const ch = src[i++]; if (ch === '{') depth++; else if (ch === '}') depth--; }
  return src.slice(m.index + 1, i);
}
const names = ['newSwing', 'onAction', 'lockPower', 'cancelSwing', 'updateSwing', 'bash'];
const body = names.map(extract).join(',\n');
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const TOP_HOLD = Number(/const TOP_HOLD = ([\d.]+)/.exec(src)[1]);               // read the real constant from main.js
const methods = new Function('CLUBS', 'clamp', 'ZONE', 'LATE', 'THREE', 'BASH_IMPACT', 'TOP_HOLD', 'markerSpeed', 'markerError', 'shapeLabel', `return ({\n${body}\n});`)(CLUBS, clamp, REAL_ZONE, REAL_LATE, THREE, 0.36, TOP_HOLD, markerSpeed, markerError, shapeLabel);

function makeGame(clubId = 'DR') {
  const log = [];
  const g = Object.create(methods);
  Object.assign(g, {
    log, state: 'aim', clubIdx: CLUBS.findIndex((c) => c.id === clubId), strikes: 0, bashes: 0, bashCd: 0, followT: 0, previewDirty: false,
    ui: { meterShow: (b) => log.push('meter:' + b), meterSet() {}, toast: (m, k) => log.push('toast:' + m) },
    camera: { setMode: (m) => log.push('cam:' + m) },
    arc: { visible: true }, arcDots: { visible: true }, landing: { visible: true },
    audio: { click() {}, meter() {}, whoosh() {} },
    golfer: { bashing: false, mode: 'idle', pose: 0, setSwing(b) { this.pose = b; this.mode = 'swing'; }, idle() { this.pose = 0; this.mode = 'idle'; },
      bash() { this.bashing = true; g.bashes++; }, setFacing() {}, root: { position: { x: 0, z: 0 }, rotation: { y: 0 } } },
    enemies: { nearest: () => null },
    later() {}, meterExtra() { return {}; }, updateLive() {},
    strike() { this.strikes++; this.swing.phase = 'follow'; this.state = 'flight'; },
  });
  g.swing = g.newSwing();
  return g;
}
const run = (g, seconds, dt = 1 / 60) => { for (let t = 0; t < seconds; t += dt) g.updateSwing(dt); };

let fails = 0;
const check = (n, ok, x = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!ok) fails++; };

// ---- baseline: an uncancelled swing still works
let g = makeGame();
g.onAction(); check('click 1 starts the backswing', g.swing.phase === 'back');
run(g, 0.5); check('backswing power rises', g.swing.value > 0.4);
g.onAction(); check('click 2 locks power and starts the downswing', g.swing.phase === 'down');
g.onAction(); run(g, 3);
check('click 3 + downswing strikes the ball exactly once', g.strikes === 1, `strikes=${g.strikes}`);

// ---- cancel during the backswing
g = makeGame();
g.onAction(); run(g, 0.7);
const poseBefore = g.golfer.pose;
check('cancel returns true mid-backswing', g.cancelSwing('Swing cancelled') === true);
check('...enters the recover phase (no snap), meter hidden', g.swing.phase === 'recover' && g.log.includes('meter:false'));
check('...swing arc hidden while recovering', !g.arc.visible && !g.landing.visible);
run(g, 0.1); const mid = g.golfer.pose;
check('golfer eases back (pose decreasing, not snapped to 0)', mid > 0 && mid < poseBefore, `${poseBefore.toFixed(2)} -> ${mid.toFixed(2)}`);
run(g, 0.5);
check('recovery finishes: idle, preview flagged for refresh, golfer back at address', g.swing.phase === 'idle' && g.previewDirty && g.golfer.mode === 'idle' && g.golfer.pose === 0);
check('no stroke was taken', g.strikes === 0);
g.onAction(); run(g, 0.3); check('a new swing can start right after', g.swing.phase === 'back');

// ---- cancel during the downswing, before and after the accuracy click
g = makeGame();
g.onAction(); run(g, 0.8); g.onAction(); run(g, 0.2);
check('cancel works mid-downswing (before the accuracy click)', g.swing.phase === 'down' && g.cancelSwing('x') && g.swing.phase === 'recover');
run(g, 1);
g = makeGame();
g.onAction(); run(g, 0.8); g.onAction(); g.onAction(); run(g, 0.1);
const clickedAndStillDown = g.swing.phase === 'down' && g.swing.clicked;
check('cancel works after the accuracy click, before impact', clickedAndStillDown && g.cancelSwing('x') && g.strikes === 0);
run(g, 3); check('...and the ball is never struck afterwards', g.strikes === 0 && g.swing.phase === 'idle');

// ---- putter (short, fast downswing)
g = makeGame('PT');
g.onAction(); run(g, 0.6); g.onAction();
check('putt: cancel inside the very short downswing', g.swing.phase === 'down' && g.cancelSwing('x') && g.strikes === 0);

// ---- nothing to cancel
g = makeGame();
check('cancel does nothing when idle', g.cancelSwing('x') === false && g.swing.phase === 'idle');
g = makeGame(); g.onAction(); run(g, 0.8); g.onAction(); g.onAction();
for (let k = 0; k < 600 && g.strikes === 0; k++) g.updateSwing(1 / 60);          // advance to the instant of impact
check('cannot cancel the follow-through after the ball is struck', g.swing.phase === 'follow' && g.cancelSwing('x') === false && g.strikes === 1);

// ---- double cancel / cancel during recover is harmless
g = makeGame(); g.onAction(); run(g, 0.5); g.cancelSwing('x');
check('second cancel during recovery is a no-op', g.cancelSwing('x') === false && g.swing.phase === 'recover');
g.onAction(); check('clicking during recovery does not start a swing', g.swing.phase === 'recover');

// ---- cancel into a bash
g = makeGame(); g.onAction(); run(g, 0.6);
g.bash();
check('F mid-backswing cancels the swing AND bashes', g.bashes === 1 && g.strikes === 0 && g.swing.phase !== 'back' && g.swing.phase !== 'down');
g = makeGame(); g.onAction(); run(g, 0.8); g.onAction(); run(g, 0.3);
g.bash();
check('F mid-downswing also cancels and bashes', g.bashes === 1 && g.strikes === 0);
g = makeGame(); g.onAction(); run(g, 0.5); g.cancelSwing('x'); g.bash();
check('F during the recovery bashes immediately', g.bashes === 1 && g.swing.phase === 'idle');
g = makeGame(); g.state = 'walk'; g.bash();
check('bash still works when not swinging at all', g.bashes === 1);
g = makeGame(); g.bashCd = 0.5; g.onAction(); run(g, 0.4); g.bash();
check('bash on cooldown does NOT cancel the swing', g.bashes === 0 && g.swing.phase === 'back');

// ---- NO SECOND CLICK: the swing cancels itself instead of auto-firing at full power
console.log('\nNo second click -> the swing cancels itself');
const tTop = (c) => 1 / (c === 'PT' ? 0.55 : 0.95);                    // seconds for the meter to reach 100%
g = makeGame();
g.onAction();
run(g, tTop('DR') - 0.1);
check('before the top: still winding up', g.swing.phase === 'back' && g.swing.value < 1);
run(g, 0.1 + TOP_HOLD * 0.5);
check(`at the top: holds at 100% for ${TOP_HOLD}s (a late click still counts)`, g.swing.phase === 'back' && g.swing.value === 1);
run(g, TOP_HOLD * 0.5 + 0.05);
check('hold elapsed with no click -> swing cancelled (recover phase)', g.swing.phase === 'recover' || g.swing.phase === 'idle');
check('...with a message', g.log.some((l) => l.startsWith('toast:Swing timed out')));
run(g, 1);
check('...no shot was taken, no stroke', g.strikes === 0);
check('...golfer eased back to address, preview refreshed', g.swing.phase === 'idle' && g.golfer.mode === 'idle' && g.golfer.pose === 0 && g.previewDirty);
g.onAction(); check('...and a fresh swing can be started straight away', g.swing.phase === 'back' && g.swing.value === 0);

// a click during the hold still locks full power
g = makeGame();
g.onAction(); run(g, tTop('DR') + TOP_HOLD * 0.8);
check('late click during the hold is accepted (still in backswing, at 100%)', g.swing.phase === 'back' && g.swing.value === 1);
g.onAction();
check('...locks 100% power and starts the downswing', g.swing.phase === 'down' && g.swing.power === 1);
g.onAction(); run(g, 3);
check('...then the shot goes ahead normally', g.strikes === 1);

// putter: used to auto-fire a full-power putt (~50 m) when you stopped clicking
g = makeGame('PT');
g.onAction(); run(g, tTop('PT') + TOP_HOLD + 0.2);
check('putter: no second click cancels (it used to fire a full-power putt)', g.strikes === 0 && (g.swing.phase === 'recover' || g.swing.phase === 'idle'));
g = makeGame('PT');
g.onAction(); run(g, tTop('PT') + TOP_HOLD * 0.5); g.onAction();
check('putter: late click during the hold still putts at full power', g.swing.phase === 'down' && g.swing.power === 1);

// the third click (accuracy) is a different thing: not clicking it is a mistimed swing, as before
g = makeGame();
g.onAction(); run(g, 0.7); g.onAction();                              // power locked, downswing running, no accuracy click
run(g, 4);
check('no THIRD click: still strikes (as a mistimed shot) - only the second click auto-cancels', g.strikes === 1 && g.swing.error > 1);

// it cannot cancel early while the player is still winding up
g = makeGame();
g.onAction(); run(g, 0.9);
check('never cancels while the meter is still rising', g.swing.phase === 'back' && g.swing.holdT === 0);

// ---- THIRD CLICK: real-time shot shaping across the widened window
console.log('\nThird click shapes the shot (hook / straight / slice)');
/** Start a driver swing, lock `power`, then let the marker fall until it reaches `at`, and click. */
function clickAt(at, power = 1) {
  const g = makeGame();
  g.onAction();
  while (g.swing.phase === 'back' && g.swing.value < power - 1e-9) g.updateSwing(1 / 240);
  g.onAction();                                                         // lock power
  let guard = 0;
  while (g.swing.phase === 'down' && g.swing.value > at && guard++ < 1e5) g.updateSwing(1 / 240);
  g.onAction();                                                         // THE THIRD CLICK
  return { g };
}
const eStraight = clickAt(0.0).g.swing;
check('click on the white line: perfect, exactly straight', eStraight.perfect === true && eStraight.error === 0);
const eEdge = clickAt(REAL_ZONE * 0.9).g.swing;
check('click anywhere inside the (wider) centre band is still straight', eEdge.perfect && eEdge.error === 0);
const hookA = clickAt(0.12).g.swing, hookB = clickAt(0.2).g.swing, hookC = clickAt(0.3).g.swing;
check('clicking early gives a hook that grows the earlier you click', hookA.error < 0 && hookB.error < hookA.error && hookC.error < hookB.error, `${hookA.error.toFixed(2)}, ${hookB.error.toFixed(2)}, ${hookC.error.toFixed(2)}`);
check('...reaching a full hook (-1) at the far early edge of the window', Math.abs(hookC.error + 1) < 0.02);
const sliceA = clickAt(-0.1).g.swing, sliceB = clickAt(-0.2).g.swing, sliceC = clickAt(-0.28).g.swing;
check('clicking late gives a slice that grows the later you click', sliceA.error > 0 && sliceB.error > sliceA.error && sliceC.error > sliceB.error, `${sliceA.error.toFixed(2)}, ${sliceB.error.toFixed(2)}, ${sliceC.error.toFixed(2)}`);
check('...a late click is NOT "perfect"', !sliceB.perfect && !hookB.perfect);
check('hook and slice are symmetric in size for the same distance from the line', Math.abs(clickAt(0.15).g.swing.error + clickAt(-0.15).g.swing.error) < 0.12);
const distinct = new Set();
for (let v = 0.3; v >= -0.28; v -= 0.01) distinct.add(Math.round(clickAt(v).g.swing.error * 10));
check('at least 12 distinguishable levels of shaping are reachable by timing alone', distinct.size >= 12, `${distinct.size} levels`);
const soft = clickAt(0.19, 0.2).g.swing;                              // a 20% shot's marker starts at 0.2: click right after the lock
check('a soft shot (20% power) can still reach a strong hook by clicking right after the lock', soft.error < -0.8, soft.error.toFixed(2));
{
  const g = makeGame(); g.onAction(); while (g.swing.value < 1) g.updateSwing(1 / 240); g.onAction();
  while (g.swing.value > 0.18) g.updateSwing(1 / 240);
  const live = markerError(g.swing.value, g.swing.power); g.onAction();
  check('the live hook/slice reading equals the shape you get when you click at that instant', Math.abs(live - g.swing.error) < 1e-9);
  check('...and the label names it', /^HOOK/.test(shapeLabel(live).text));
}
{
  const g = makeGame(); g.onAction(); run(g, 0.7); g.onAction(); run(g, 6);
  check('no third click: strikes at the far end of the slice window as a mis-hit (1.25)', g.strikes === 1 && g.swing.error === 1.25);
}
{
  const g = makeGame(); g.onAction(); while (g.swing.value < 1) g.updateSwing(1 / 240); g.onAction();
  const sample = (lo, hi) => { let t = 0, v0 = null; while (g.swing.value > lo && g.swing.phase === 'down') { if (g.swing.value <= hi) { if (v0 === null) v0 = g.swing.value; t += 1 / 240; } g.updateSwing(1 / 240); } return (v0 - g.swing.value) / t; };
  const outside = sample(0.8, 0.9), inside = sample(0.0, 0.1);
  check('marker speed: slower inside the shaping window than far from the line, but not crawling', inside < outside * 0.9 && inside > outside * 0.6, `${inside.toFixed(2)} vs ${outside.toFixed(2)} units/s`);
}

// ---- armed powerups survive a cancel (they are only consumed in strike())
check('powerups are consumed in strike(), never at swing start (so cancelling keeps them)', /strike\(\) \{[\s\S]*?this\.spend\(k\)/.test(src) && /spend\(id\) \{ this\.inv\[id\]--; this\.powerupsUsed\+\+; \}/.test(src) && !/onAction\(\) \{[\s\S]*?this\.(inv\[|spend)/.test(extract('onAction')));

console.log(fails ? `\n${fails} FAILED` : '\nall swing-cancel checks passed');
process.exit(fails ? 1 : 0);
