// Mobile check: drive the game in an emulated phone (touch input, small screen) and report what the controls do.
//   node tools/mobile-check.mjs [width height]          needs the dev server on :5173 (npm run dev) and Edge/Chrome; shots land in shots/
import { mkdirSync } from 'node:fs';
import { launch } from './browser.mjs';

const W = +process.argv[2] || 844, H = +process.argv[3] || 390;
mkdirSync('shots', { recursive: true });
let fails = 0;
const check = (n, ok, x = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!ok) fails++; };

const b = await launch('http://127.0.0.1:5173/?q=low', { width: W, height: H });
await b.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 2, mobile: true });
await b.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
await b.send('Page.reload');
await b.waitFor('window.__game && window.__game.state === "title"', 120000);

const touch = async (type, pts) => b.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
const tap = async (x, y) => { await touch('touchStart', [[x, y]]); await b.sleep(60); await touch('touchEnd', []); await b.sleep(120); };
const drag = async (x, y, dx, dy, steps = 8) => {
  await touch('touchStart', [[x, y]]);
  for (let i = 1; i <= steps; i++) { await touch('touchMove', [[x + (dx * i) / steps, y + (dy * i) / steps]]); await b.sleep(40); }
  await touch('touchEnd', []); await b.sleep(200);
};
const centre = (sel) => b.eval(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2, r.width, r.height]; })()`);
const g = (expr) => b.eval(`__game.${expr}`);

check('the page sees a coarse (finger) pointer and turns touch controls on', await b.eval('matchMedia("(pointer: coarse)").matches && document.body.classList.contains("touch")'));
check('a phone-sized screen gets the compact layout', W >= 600 && H >= 600 ? true : await b.eval('document.body.classList.contains("compact")'));
check('graphics default to Performance on a touch device', await g('qKey') === 'low');
await b.shot(`shots/m-title-${W}x${H}.png`);

await b.eval('__game.startRun()');
await b.waitFor('__game.state === "intro"', 120000);
if (H > W) {
  // a phone held upright: the game asks for landscape and pauses itself
  await b.sleep(1500);
  check('upright phone: the "turn your phone sideways" screen covers the game', await b.eval('getComputedStyle(document.getElementById("rotate")).display !== "none"'));
  check('...and the game is paused behind it', await g('paused'));
  await b.shot(`shots/m-portrait-${W}x${H}.png`);
  await b.close();
  console.log(fails ? `\n${fails} FAILED` : '\nall mobile checks passed');
  process.exit(fails ? 1 : 0);
}
const [sx, sy] = await centre('#hud');                                   // tap anywhere on the course: skips the fly-over
await tap(sx, sy);
check('a tap skips the fly-over', await b.eval('__game.state === "aim"'), await g('state'));
await b.sleep(2500);
await b.shot(`shots/m-aim-${W}x${H}.png`);

// the controls exist, are visible and sit inside the screen
for (const id of ['tSwing', 'tBash', 'tUp', 'tDown', 'tAuto', 'tPause', 'tMute']) {
  const [x, y, w, h] = await centre('#' + id);
  check(`#${id} is on screen and big enough to hit (${w.toFixed(0)}x${h.toFixed(0)})`, w >= 34 && h >= 34 && x - w / 2 >= 0 && y - h / 2 >= 0 && x + w / 2 <= W && y + h / 2 <= H);
}
// nothing important overlaps the swing button
const rect = (sel) => b.eval(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; })()`);
const hit = (a, c) => a.l < c.r && a.r > c.l && a.t < c.b && a.b > c.t;
const swing = await rect('#tSwing');
for (const sel of ['#tBash', '#tUp', '#tDown', '#tAuto', '#clubPanel', '#powerups', '#mapWrap', '#holeCard', '#vitals', '#wind', '#tIcons']) check(`${sel} does not overlap the SWING button`, !hit(await rect(sel), swing));
const pairs = [['#holeCard', '#vitals'], ['#vitals', '#wind'], ['#holeCard', '#wind'], ['#wind', '#mapWrap'], ['#tIcons', '#mapWrap'], ['#tIcons', '#vitals'], ['#clubPanel', '#powerups'], ['#powerups', '#tBash'], ['#tAuto', '#mapWrap'], ['#tUp', '#mapWrap']];
for (const [a, c] of pairs) check(`${a} and ${c} do not overlap`, !hit(await rect(a), await rect(c)));

// drag aims, vertical drag sets the distance
const yaw0 = await g('aimYaw');
await drag(W * 0.5, H * 0.45, 120, 0);
const yaw1 = await g('aimYaw');
check('dragging right/left turns the aim', Math.abs(yaw1 - yaw0) > 0.2, `${yaw0.toFixed(3)} -> ${yaw1.toFixed(3)}`);
await b.sleep(400);
await drag(W * 0.5, H * 0.45, 0, 90);                 // (the target can already sit at the club's maximum, so go down first, then up)
await b.sleep(400);
const td0 = await g('plan?.target ?? 0');
await drag(W * 0.5, H * 0.45, 0, -60);
await b.sleep(400);
const td1 = await g('plan?.target ?? 0');
check('dragging up raises the target distance', td1 > td0 + 5, `${td0.toFixed(0)} -> ${td1.toFixed(0)} m`);
await drag(W * 0.5, H * 0.45, 0, 40);
await b.sleep(400);
check('dragging down lowers it again', (await g('plan?.target ?? 0')) < td1 - 3, `${(await g('plan?.target ?? 0')).toFixed(0)} m`);
check('a plain tap on the course does not start a swing', await (async () => { await tap(W * 0.5, H * 0.4); return b.eval('__game.swing.phase === "idle"'); })());

// club and shape chips
const club0 = await g('clubIdx');
const ids = await b.eval('[...document.querySelectorAll("#clubList span")].map((s) => s.dataset.id)');
const other = ids.filter((id, i) => i !== club0 && id !== 'PT')[2];                 // any club but the current one and the putter
const [cx, cy] = await centre(`#clubList span[data-id="${other}"]`);
await tap(cx, cy);
check('tapping a club chip selects that club', (await g('clubIdx')) === ids.indexOf(other), `club ${club0} -> ${await g('clubIdx')} (tapped ${other})`);
const shapes = await b.eval('[...document.querySelectorAll("#shapeList span")].map((s) => s.dataset.id)');
if (shapes.length > 1) {
  const [shx, shy] = await centre(`#shapeList span[data-id="${shapes[1]}"]`);
  await tap(shx, shy);
  check('tapping a shape chip selects that shape', (await g('shapeId')) === shapes[1], await g('shapeId'));
}
const [ax, ay] = await centre('#tAuto'); await drag(W * 0.5, H * 0.45, 150, 0); await tap(ax, ay);
check('the AUTO button re-aims at the target', Math.abs((await g('aimYaw')) - (await g('suggestAim()'))) < 0.02);

// the swing: three taps on the big button
const [bx, by] = await centre('#tSwing');
await tap(bx, by);
check('tap 1 starts the backswing and the power meter appears', (await g('swing.phase')) === 'back' && await b.eval('!document.getElementById("meterWrap").classList.contains("hidden")'));
await b.sleep(300);
check('while swinging the club panel and powerups hand the screen to the meter', await b.eval('getComputedStyle(document.getElementById("clubPanel")).display === "none"'));
const [cax, cay] = await centre('#tCancel');
check('a CANCEL button is shown while swinging', cax > 0 && cay > 0);
await b.shot(`shots/m-swing-${W}x${H}.png`);
const mw = await rect('#meterWrap'), sb = await rect('#tSwing'), cb = await rect('#tCancel'), bsh = await rect('#tBash');
check('the power meter does not run under the SWING, CANCEL or BASH buttons', !hit(mw, sb) && !hit(mw, cb) && !hit(mw, bsh));
await tap(bx, by);
check('tap 2 locks the power and starts the downswing', (await g('swing.phase')) === 'down' || (await g('swing.phase')) === 'follow', await g('swing.phase'));
await tap(cax, cay);
await b.sleep(500);
await tap(bx, by); await b.sleep(200);
check('✕ CANCEL aborts a swing with no stroke counted', (await g('strokes')) === 0);
await b.sleep(800);
await tap(bx, by); await b.sleep(250); await tap(bx, by); await b.sleep(900); await tap(bx, by);
await b.sleep(2500);
check('three taps complete a shot: a stroke is counted and the ball is away', (await g('strokes')) === 1 && ['flight', 'walk'].includes(await g('state')), `strokes ${await g('strokes')}, state ${await g('state')}`);
await b.shot(`shots/m-flight-${W}x${H}.png`);

// pause button
const [px, py] = await centre('#tPause');
await tap(px, py);
check('the pause button pauses the game', await g('paused'));
await b.shot(`shots/m-pause-${W}x${H}.png`);

console.log('console errors:', b.logs.filter((l) => !/PCFSoftShadowMap/.test(l)));
console.log(fails ? `\n${fails} FAILED` : '\nall mobile checks passed');
await b.close();
process.exit(fails ? 1 : 0);
